import fs from 'node:fs/promises';
import path from 'node:path';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { ApiError } from './ApiError.js';

export const BULK_MAX_ROWS = 500;

export const TEMPLATE_COLUMNS = [
  { key: 'sku', header: 'sku', width: 16 },
  { key: 'name', header: 'name', width: 28 },
  { key: 'categoryId', header: 'categoryId', width: 38 },
  { key: 'category', header: 'category', width: 22 },
  { key: 'subcategory', header: 'subcategory', width: 18 },
  { key: 'targetGender', header: 'targetGender', width: 15 },
  { key: 'brand', header: 'brand', width: 18 },
  { key: 'description', header: 'description', width: 42 },
  { key: 'fabric', header: 'fabric', width: 16 },
  { key: 'fit', header: 'fit', width: 16 },
  { key: 'price', header: 'price', width: 12 },
  { key: 'compareAtPrice', header: 'compareAtPrice', width: 15 },
  { key: 'costPrice', header: 'costPrice', width: 12 },
  { key: 'taxPercent', header: 'taxPercent', width: 12 },
  { key: 'badge', header: 'badge', width: 16 },
  { key: 'tags', header: 'tags', width: 26 },
  { key: 'images', header: 'images', width: 38 },
  { key: 'sizes', header: 'sizes', width: 16 },
  { key: 'colors', header: 'colors', width: 18 },
  { key: 'variants', header: 'variants', width: 44 },
  { key: 'stock', header: 'stock', width: 10 },
  { key: 'lowStockThreshold', header: 'lowStockThreshold', width: 18 },
  { key: 'weight', header: 'weight', width: 14 },
  { key: 'dimensions', header: 'dimensions', width: 18 },
  { key: 'deliveryDays', header: 'deliveryDays', width: 14 },
  { key: 'freeShipping', header: 'freeShipping', width: 14 },
  { key: 'flashSale', header: 'flashSale', width: 12 },
  { key: 'onSale', header: 'onSale', width: 12 },
  { key: 'offerCategory', header: 'offerCategory', width: 18 },
  { key: 'featured', header: 'featured', width: 12 },
  { key: 'status', header: 'status', width: 14 },
];

const HEADER_ALIASES = {
  sku: 'sku',
  productsku: 'sku',
  name: 'name',
  productname: 'name',
  title: 'name',
  categoryid: 'categoryId',
  category: 'category',
  categoryname: 'category',
  subcategory: 'subcategory',
  subcategoryname: 'subcategory',
  targetgender: 'targetGender',
  gender: 'targetGender',
  brand: 'brand',
  brandname: 'brand',
  brandid: 'brandId',
  description: 'description',
  productdescription: 'description',
  fabric: 'fabric',
  fit: 'fit',
  price: 'price',
  sellingprice: 'price',
  saleprice: 'price',
  compareatprice: 'compareAtPrice',
  regularprice: 'compareAtPrice',
  mrp: 'compareAtPrice',
  costprice: 'costPrice',
  taxpercent: 'taxPercent',
  tax: 'taxPercent',
  badge: 'badge',
  productbadge: 'badge',
  tags: 'tags',
  images: 'images',
  image: 'images',
  imageurl: 'images',
  imageurls: 'images',
  productimages: 'images',
  sizes: 'sizes',
  size: 'sizes',
  colors: 'colors',
  color: 'colors',
  variants: 'variants',
  stock: 'stock',
  totalstock: 'stock',
  lowstockthreshold: 'lowStockThreshold',
  weight: 'weight',
  productweight: 'weight',
  weightkg: 'weightKg',
  dimensions: 'dimensions',
  productdimensions: 'dimensions',
  deliverydays: 'deliveryDays',
  deliveryinformation: 'deliveryDays',
  deliveryinfo: 'deliveryDays',
  freeshipping: 'freeShipping',
  flashsale: 'flashSale',
  onsale: 'onSale',
  offercategory: 'offerCategory',
  featured: 'featured',
  status: 'status',
  productstatus: 'status',
};

const FORMULA_PREFIX_REGEX = /^\s*[=+\-@\t\r]/;

/**
 * Neutralizes spreadsheet formula injection (CSV/Excel cells starting with =, +, -, @, tab, CR).
 */
export const sanitizeCsvCell = (value) => {
  if (value === null || value === undefined) return '';
  const str = String(value);
  const safe = FORMULA_PREFIX_REGEX.test(str) ? `'${str}` : str;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
};

export const buildSafeCsv = (headers = [], rows = []) => {
  const lines = [headers.map(sanitizeCsvCell).join(',')];
  for (const row of rows) {
    lines.push(row.map(sanitizeCsvCell).join(','));
  }
  return `\uFEFF${lines.join('\r\n')}`;
};

/**
 * Strips leading formula-trigger apostrophe if a file was previously escaped,
 * while preventing unescaped dangerous formulas from being treated silently.
 */
const cleanImportedCell = (rawVal) => {
  if (rawVal === null || rawVal === undefined) return '';
  if (rawVal instanceof Date) return rawVal.toISOString();
  if (typeof rawVal === 'object') {
    if (Array.isArray(rawVal.richText)) {
      return rawVal.richText.map((part) => part.text || '').join('');
    }
    if (rawVal.hyperlink && rawVal.text !== undefined) {
      return String(rawVal.text);
    }
    if (rawVal.result !== undefined) {
      return rawVal.result === null ? '' : String(rawVal.result);
    }
    if (rawVal.text !== undefined) {
      return String(rawVal.text);
    }
    return '';
  }
  return String(rawVal);
};

export const parseCsvText = (rawText = '', delimiter = ',') => {
  const text = String(rawText || '').replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cell);
      cell = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') {
        i += 1;
      }
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else if (ch === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  if (inQuotes) {
    throw new ApiError(400, 'Malformed CSV file: unclosed quote detected.', {
      code: 'MALFORMED_CSV',
    });
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }

  return rows;
};

const normalizeHeaderKey = (header = '') =>
  String(header || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

const hasZipSignature = (buf) =>
  Boolean(buf && buf.length >= 4 && buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04);

const isLikelyBinaryBuffer = (buf) => Boolean(buf && buf.includes(0x00));

const isRowEmpty = (cells = []) => cells.every((c) => String(c ?? '').trim() === '');

const isTemplateFooterMarker = (cells = []) => {
  const first = String(cells[0] ?? '').trim().toUpperCase();
  return (
    first.startsWith('LA PRIMORÀ — BULK') ||
    first.startsWith('LA PRIMORA — BULK') ||
    first.startsWith('LA PRIMORÀ - BULK')
  );
};

const detectHeaderRowIndex = (grid = []) => {
  let bestIdx = -1;
  let bestScore = 0;
  const scanLimit = Math.min(grid.length, 30);

  for (let i = 0; i < scanLimit; i += 1) {
    const row = grid[i];
    if (!Array.isArray(row) || isRowEmpty(row)) continue;

    let matches = 0;
    const matchedKeys = new Set();
    for (const cell of row) {
      const target = HEADER_ALIASES[normalizeHeaderKey(cleanImportedCell(cell))];
      if (target && !matchedKeys.has(target)) {
        matchedKeys.add(target);
        matches += 1;
      }
    }

    // Prefer rows matching core product fields (sku / name / price / category)
    if (matches > bestScore) {
      bestScore = matches;
      bestIdx = i;
    }
  }

  return bestScore >= 2 ? bestIdx : -1;
};

const convertGridToRowRecords = (grid = []) => {
  if (!Array.isArray(grid) || grid.length === 0) {
    throw new ApiError(400, 'The uploaded file is empty.', { code: 'EMPTY_BULK_FILE' });
  }

  if (grid.every((row) => isRowEmpty(row))) {
    throw new ApiError(400, 'No header row found in uploaded file.', { code: 'EMPTY_BULK_FILE' });
  }

  const headerRowIdx = detectHeaderRowIndex(grid);
  if (headerRowIdx === -1) {
    throw new ApiError(
      400,
      'Unrecognized template headers. Ensure the sheet has columns like sku, name, category, and price.',
      { code: 'INVALID_TEMPLATE_HEADERS' }
    );
  }

  const rawHeaders = grid[headerRowIdx].map((h) => cleanImportedCell(h).trim());
  const mappedHeaders = rawHeaders.map((h) => HEADER_ALIASES[normalizeHeaderKey(h)] || null);

  const records = [];
  for (let i = headerRowIdx + 1; i < grid.length; i += 1) {
    const cells = grid[i];
    if (isRowEmpty(cells)) continue;
    if (isTemplateFooterMarker(cells)) break;

    const data = {};
    for (let c = 0; c < mappedHeaders.length; c += 1) {
      const targetKey = mappedHeaders[c];
      if (!targetKey) continue;
      const val = cleanImportedCell(cells[c]).trim();
      if (data[targetKey] === undefined || val !== '') {
        data[targetKey] = val;
      }
    }

    if (data.weight === undefined || data.weight === '') {
      if (data.weightKg !== undefined && data.weightKg !== '') {
        const numericWeight = Number(data.weightKg);
        data.weight = !Number.isNaN(numericWeight) ? `${numericWeight} kg` : String(data.weightKg);
      }
    }
    delete data.weightKg;

    records.push({
      rowNumber: i + 1,
      raw: data,
    });

    if (records.length > BULK_MAX_ROWS) {
      throw new ApiError(
        400,
        `Bulk upload limit exceeded: maximum ${BULK_MAX_ROWS} product rows allowed per file.`,
        { code: 'BULK_ROW_LIMIT_EXCEEDED' }
      );
    }
  }

  if (records.length === 0) {
    throw new ApiError(400, 'No product data rows found beneath the header row.', {
      code: 'NO_PRODUCT_ROWS',
    });
  }

  return {
    headers: rawHeaders.filter(Boolean),
    rows: records,
  };
};

const extractWorksheetGrid = (worksheet) => {
  const grid = [];
  const maxCols = Math.min(Math.max(worksheet.columnCount || 40, 40), 100);
  worksheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    const cells = [];
    for (let col = 1; col <= maxCols; col += 1) {
      cells.push(cleanImportedCell(row.getCell(col).value));
    }
    while (grid.length < rowNumber - 1) {
      grid.push([]);
    }
    grid.push(cells);
  });
  return grid;
};

const loadXlsxWorkbookSafely = async (fileBuffer) => {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(fileBuffer);
    return workbook;
  } catch {
    // OpenPyXL writes worksheet rel targets like Target="/xl/comments/comment1.xml" which trigger
    // an ExcelJS reconciliation TypeError; sanitize rel targets in memory and retry.
    const zip = await JSZip.loadAsync(fileBuffer);
    const relEntries = Object.keys(zip.files).filter((name) =>
      /^xl\/worksheets\/_rels\/[^/]+\.rels$/i.test(name)
    );
    for (const entryName of relEntries) {
      const xml = await zip.file(entryName).async('string');
      const cleaned = xml
        .replace(/<Relationship[^>]*Type="[^"]*\/(?:comments|vmlDrawing)"[^>]*\/>/gi, '')
        .replace(/Target="\/xl\/worksheets\//gi, 'Target="')
        .replace(/Target="\/xl\//gi, 'Target="../');
      zip.file(entryName, cleaned);
    }
    const wbRel = zip.file('xl/_rels/workbook.xml.rels');
    if (wbRel) {
      const wbXml = await wbRel.async('string');
      zip.file('xl/_rels/workbook.xml.rels', wbXml.replace(/Target="\/xl\//gi, 'Target="'));
    }
    const repairedBuffer = await zip.generateAsync({ type: 'nodebuffer' });
    const retried = new ExcelJS.Workbook();
    await retried.xlsx.load(repairedBuffer);
    return retried;
  }
};

export const parseBulkSpreadsheetFile = async (file) => {
  if (!file || !file.path) {
    throw new ApiError(400, 'No spreadsheet file uploaded.', { code: 'NO_FILE_UPLOADED' });
  }

  const ext = path.extname(file.originalname || file.path).toLowerCase();
  const fileBuffer = await fs.readFile(file.path);

  if (!fileBuffer || fileBuffer.length === 0) {
    throw new ApiError(400, 'The uploaded file is empty.', { code: 'EMPTY_BULK_FILE' });
  }

  if (ext === '.xlsx') {
    if (!hasZipSignature(fileBuffer)) {
      throw new ApiError(400, 'Invalid or corrupted Excel (.xlsx) file signature.', {
        code: 'INVALID_XLSX_FILE',
      });
    }

    let workbook;
    try {
      workbook = await loadXlsxWorkbookSafely(fileBuffer);
    } catch {
      throw new ApiError(400, 'Failed to read Excel (.xlsx) workbook. Ensure it is not password-protected or corrupted.', {
        code: 'MALFORMED_XLSX',
      });
    }

    if (!workbook.worksheets || workbook.worksheets.length === 0) {
      throw new ApiError(400, 'The Excel workbook has no worksheets.', { code: 'EMPTY_BULK_FILE' });
    }

    // Prioritize worksheets named Products/Catalog, otherwise scan all worksheets for valid product headers
    const orderedSheets = [...workbook.worksheets].sort((a, b) => {
      const aPreferred = /product|catalog|item/i.test(a.name || '') ? 0 : 1;
      const bPreferred = /product|catalog|item/i.test(b.name || '') ? 0 : 1;
      return aPreferred - bPreferred;
    });

    let selectedGrid = null;
    for (const sheet of orderedSheets) {
      const candidateGrid = extractWorksheetGrid(sheet);
      if (detectHeaderRowIndex(candidateGrid) !== -1) {
        selectedGrid = candidateGrid;
        break;
      }
    }

    if (!selectedGrid) {
      selectedGrid = extractWorksheetGrid(orderedSheets[0]);
    }

    return {
      fileType: 'xlsx',
      ...convertGridToRowRecords(selectedGrid),
    };
  }

  if (ext === '.csv') {
    if (isLikelyBinaryBuffer(fileBuffer)) {
      throw new ApiError(400, 'Invalid CSV file content (binary bytes detected).', {
        code: 'INVALID_CSV_FILE',
      });
    }
    const text = fileBuffer.toString('utf8');
    let grid = parseCsvText(text, ',');
    if (detectHeaderRowIndex(grid) === -1 && text.includes(';')) {
      const semiGrid = parseCsvText(text, ';');
      if (detectHeaderRowIndex(semiGrid) !== -1) {
        grid = semiGrid;
      }
    } else if (detectHeaderRowIndex(grid) === -1 && text.includes('\t')) {
      const tabGrid = parseCsvText(text, '\t');
      if (detectHeaderRowIndex(tabGrid) !== -1) {
        grid = tabGrid;
      }
    }

    return {
      fileType: 'csv',
      ...convertGridToRowRecords(grid),
    };
  }

  throw new ApiError(400, 'Unsupported file format. Allowed formats: .xlsx, .csv', {
    code: 'INVALID_BULK_FILE_TYPE',
  });
};

export const buildTemplateSampleRows = (categories = [], brands = []) => {
  const firstCat = categories[0] || { id: '', name: "Women's Western" };
  const secondCat = categories[1] || categories[0] || { id: '', name: "Men's Casuals" };
  const firstBrand = brands[0]?.name || 'Aura Studio';
  const secondBrand = brands[1]?.name || firstBrand;

  return [
    {
      sku: 'LP-SAMPLE-W-001',
      name: 'Silk Blend Draped Blouse',
      categoryId: firstCat.id || '',
      category: firstCat.name || "Women's Western",
      subcategory: '',
      targetGender: 'women',
      brand: firstBrand,
      description: 'Refined draped silk-blend top tailored for effortless day-to-evening dressing.',
      fabric: 'Silk Blend',
      fit: 'Regular Fit',
      price: 2499,
      compareAtPrice: 3299,
      costPrice: 1050,
      taxPercent: 5,
      badge: 'New Arrival',
      tags: 'women,silk,top,new',
      images: '',
      sizes: 'S,M,L',
      colors: 'Ivory,Black',
      variants: JSON.stringify([
        { size: 'S', color: 'Ivory', stock: 10, sku: 'LP-SAMPLE-W-001-S-IVO' },
        { size: 'M', color: 'Ivory', stock: 15, sku: 'LP-SAMPLE-W-001-M-IVO' },
        { size: 'L', color: 'Black', stock: 12, sku: 'LP-SAMPLE-W-001-L-BLA' },
      ]),
      stock: 37,
      lowStockThreshold: 8,
      weight: '0.32 kg',
      dimensions: '32x25x4 cm',
      deliveryDays: '3-5 Days',
      freeShipping: 'true',
      flashSale: 'false',
      onSale: 'false',
      offerCategory: '',
      featured: 'false',
      status: 'Draft',
    },
    {
      sku: 'LP-SAMPLE-M-002',
      name: 'Tailored Linen Mandarin Shirt',
      categoryId: secondCat.id || '',
      category: secondCat.name || "Men's Casuals",
      subcategory: '',
      targetGender: 'men',
      brand: secondBrand,
      description: 'Breathable pure-linen mandarin collar shirt with clean French seams.',
      fabric: '100% Linen',
      fit: 'Tailored Fit',
      price: 2199,
      compareAtPrice: 2899,
      costPrice: 890,
      taxPercent: 5,
      badge: 'Bestseller',
      tags: 'men,linen,shirt,summer',
      images: '',
      sizes: 'M,L,XL',
      colors: 'Sand,Olive',
      variants: '',
      stock: 60,
      lowStockThreshold: 10,
      weight: '0.28 kg',
      dimensions: '34x27x3 cm',
      deliveryDays: '2-4 Days',
      freeShipping: 'true',
      flashSale: 'false',
      onSale: 'true',
      offerCategory: 'Festive Edit',
      featured: 'false',
      status: 'Draft',
    },
  ];
};

export const generateBulkTemplateFile = async ({
  format = 'xlsx',
  categories = [],
  brands = [],
} = {}) => {
  const sampleRows = buildTemplateSampleRows(categories, brands);

  if (format === 'csv') {
    const headers = TEMPLATE_COLUMNS.map((c) => c.header);
    const dataRows = sampleRows.map((row) => TEMPLATE_COLUMNS.map((c) => row[c.key] ?? ''));
    return {
      contentType: 'text/csv; charset=utf-8',
      filename: 'laprimora-bulk-products-template.csv',
      buffer: Buffer.from(buildSafeCsv(headers, dataRows), 'utf8'),
    };
  }

  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'La Primora';
  workbook.created = new Date();

  const sheet = workbook.addWorksheet('Products');
  sheet.columns = TEMPLATE_COLUMNS;

  const headerRow = sheet.getRow(1);
  headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  headerRow.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FF8E1443' },
  };

  for (const sample of sampleRows) {
    sheet.addRow(sample);
  }
  sheet.views = [{ state: 'frozen', ySplit: 1 }];

  const refSheet = workbook.addWorksheet('Categories & Guide');
  refSheet.columns = [
    { header: 'Category ID (UUID)', key: 'id', width: 40 },
    { header: 'Category Name', key: 'name', width: 26 },
    { header: 'Category Slug', key: 'slug', width: 24 },
    { header: 'Parent Category', key: 'parent', width: 22 },
  ];
  const refHeader = refSheet.getRow(1);
  refHeader.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  refHeader.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FF334155' },
  };

  for (const cat of categories) {
    refSheet.addRow({
      id: cat.id,
      name: cat.name,
      slug: cat.slug,
      parent: cat.parent?.name || '-',
    });
  }

  refSheet.addRow({});
  refSheet.addRow({ id: 'FIELD GUIDE', name: 'ALLOWED VALUES / NOTES' });
  refSheet.addRow({ id: 'status', name: 'Draft, Published, Archived' });
  refSheet.addRow({
    id: 'targetGender',
    name: 'women, men, girls, boys, kids_boy, kids_girl, unisex',
  });
  refSheet.addRow({
    id: 'images',
    name: 'Valid https:// URLs, Cloudinary URLs, or /uploads/... paths (comma or | separated). Leave blank to upload images in UI.',
  });
  refSheet.addRow({
    id: 'variants vs sizes+colors',
    name: 'Supply variants JSON array OR comma-separated sizes & colors (stock auto-distributed). Total stock equals sum of variant stocks when variants exist.',
  });

  const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
  return {
    contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    filename: 'laprimora-bulk-products-template.xlsx',
    buffer,
  };
};
