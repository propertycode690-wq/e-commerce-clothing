import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { afterAll, describe, expect, it } from 'vitest';
import {
  buildSafeCsv,
  generateBulkTemplateFile,
  parseBulkSpreadsheetFile,
  parseCsvText,
  sanitizeCsvCell,
} from '../../src/utils/bulkSpreadsheet.js';

const tempFiles = [];

const makeTempFile = async (filename, content) => {
  const fullPath = path.join(os.tmpdir(), `vitest-bulk-${Date.now()}-${Math.random().toString(36).slice(2)}-${filename}`);
  await fs.writeFile(fullPath, content);
  tempFiles.push(fullPath);
  return { originalname: filename, path: fullPath, size: Buffer.byteLength(content) };
};

afterAll(async () => {
  await Promise.all(
    tempFiles.map(async (p) => {
      try {
        await fs.unlink(p);
      } catch {
        // Ignore cleanup
      }
    })
  );
});

describe('Bulk spreadsheet parser, generator & formula-injection utilities', () => {
  it('neutralizes formula injection prefixes in exported CSV cells', () => {
    expect(sanitizeCsvCell('=CMD|"/C calc"!A0')).toBe(`"'=CMD|""/C calc""!A0"`);
    expect(sanitizeCsvCell('+1+1')).toBe("'+1+1");
    expect(sanitizeCsvCell('-SUM(A1:A2)')).toBe("'-SUM(A1:A2)");
    expect(sanitizeCsvCell('@IMPORTXML')).toBe("'@IMPORTXML");
    expect(sanitizeCsvCell('Regular Product, Silk')).toBe('"Regular Product, Silk"');
  });

  it('parses RFC-4180 CSV with BOM, quoted JSON, and commas cleanly', () => {
    const csv = `\uFEFFsku,name,variants\r\nLP-1,"Silk Top, Ribbed","[{""size"":""S"",""stock"":5}]"\r\n`;
    const grid = parseCsvText(csv);
    expect(grid[0]).toEqual(['sku', 'name', 'variants']);
    expect(grid[1][0]).toBe('LP-1');
    expect(grid[1][1]).toBe('Silk Top, Ribbed');
    expect(grid[1][2]).toBe('[{"size":"S","stock":5}]');
  });

  it('generates real .xlsx and .csv templates and round-trips .xlsx cleanly', async () => {
    const categories = [
      { id: 'cat-1', name: "Women's Western", slug: 'women-s-western', parent: null },
      { id: 'cat-2', name: "Men's Casuals", slug: 'men-s-casuals', parent: null },
    ];
    const brands = [{ id: 'b-1', name: 'Aura Studio' }];

    const xlsxTemplate = await generateBulkTemplateFile({ format: 'xlsx', categories, brands });
    expect(xlsxTemplate.filename).toBe('laprimora-bulk-products-template.xlsx');
    expect(xlsxTemplate.buffer.subarray(0, 2).toString()).toBe('PK');

    const tmpXlsx = await makeTempFile('template.xlsx', xlsxTemplate.buffer);
    const parsed = await parseBulkSpreadsheetFile(tmpXlsx);
    expect(parsed.fileType).toBe('xlsx');
    expect(parsed.rows.length).toBe(2);
    expect(parsed.rows[0].raw.sku).toBe('LP-SAMPLE-W-001');
    expect(parsed.rows[0].raw.categoryId).toBe('cat-1');

    const csvTemplate = await generateBulkTemplateFile({ format: 'csv', categories, brands });
    const csvText = csvTemplate.buffer.toString('utf8');
    expect(csvText).toContain('LP-SAMPLE-W-001');
    expect(csvText).toContain('LP-SAMPLE-M-002');
  });

  it('rejects corrupted .xlsx magic bytes and binary bytes inside .csv', async () => {
    const badXlsx = await makeTempFile('fake.xlsx', Buffer.from('not-a-zip-archive'));
    await expect(parseBulkSpreadsheetFile(badXlsx)).rejects.toMatchObject({
      code: 'INVALID_XLSX_FILE',
    });

    const badCsv = await makeTempFile('binary.csv', Buffer.from([0x41, 0x00, 0x42]));
    await expect(parseBulkSpreadsheetFile(badCsv)).rejects.toMatchObject({
      code: 'INVALID_CSV_FILE',
    });
  });

  it('builds safe error-report CSV with UTF-8 BOM and neutralized formulas', () => {
    const csv = buildSafeCsv(['Row', 'Reason'], [[2, '=HYPERLINK("http://evil.com")']]);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain(`2,"'=HYPERLINK(""http://evil.com"")"`);
  });

  it('detects product headers on non-first sheet and beneath banner title rows + supports semicolon CSV', async () => {
    const wb = new ExcelJS.Workbook();
    const guideSheet = wb.addWorksheet('Instructions');
    guideSheet.addRow(['LA PRIMORA TEMPLATE GUIDE']);
    guideSheet.addRow(['Fill out Products sheet']);

    const prodSheet = wb.addWorksheet('Products');
    prodSheet.addRow(['LA PRIMORA BULK UPLOAD']);
    prodSheet.addRow([]);
    prodSheet.addRow(['sku', 'name', 'category', 'price', 'stock']);
    prodSheet.addRow(['BN-001', 'Banner Sheet Dress', "Women's Western", 1999, 10]);

    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    const tmpMulti = await makeTempFile('multi-sheet.xlsx', buf);
    const parsedXlsx = await parseBulkSpreadsheetFile(tmpMulti);
    expect(parsedXlsx.rows).toHaveLength(1);
    expect(parsedXlsx.rows[0].raw.sku).toBe('BN-001');
    expect(parsedXlsx.rows[0].rowNumber).toBe(4);

    const semiCsv = await makeTempFile(
      'semi.csv',
      Buffer.from('sku;name;category;price;stock\nSEMI-1;Linen Shirt;Men;1499;20\n', 'utf8')
    );
    const parsedSemi = await parseBulkSpreadsheetFile(semiCsv);
    expect(parsedSemi.rows).toHaveLength(1);
    expect(parsedSemi.rows[0].raw.sku).toBe('SEMI-1');
  });

  it('repairs and parses .xlsx files containing OpenPyXL /xl/comments/ relationship targets', async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Products');
    ws.addRow(['sku', 'name', 'category', 'price', 'stock']);
    ws.addRow(['CMT-001', 'Commented Kurta', "Women's Ethnic", 1599, 12]);
    const cleanBuf = await wb.xlsx.writeBuffer();

    const zip = await JSZip.loadAsync(cleanBuf);
    const relPath = 'xl/worksheets/_rels/sheet1.xml.rels';
    const existingRel = zip.file(relPath)
      ? await zip.file(relPath).async('string')
      : '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>';
    const injectedRel = existingRel.replace(
      '</Relationships>',
      '<Relationship Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments" Target="/xl/comments/comment1.xml" Id="comments"/></Relationships>'
    );
    zip.file(relPath, injectedRel);
    const openpyxlStyleBuf = await zip.generateAsync({ type: 'nodebuffer' });

    const tmpCommentXlsx = await makeTempFile('openpyxl-comments.xlsx', openpyxlStyleBuf);
    const parsed = await parseBulkSpreadsheetFile(tmpCommentXlsx);
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0].raw.sku).toBe('CMT-001');
  });
});
