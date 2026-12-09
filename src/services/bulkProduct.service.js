import path from 'node:path';
import multer from 'multer';
import { getCloudinaryStatus } from '../config/cloudinary.js';
import { prisma } from '../config/database.js';
import { ApiError } from '../utils/ApiError.js';
import { slugify } from '../utils/formatters.js';
import * as productService from './product.service.js';

export const bulkSpreadsheetUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 5 * 1024 * 1024,
    files: 1,
  },
});

const CSV_HEADERS = [
  'sku',
  'name',
  'category',
  'brand',
  'price',
  'compareAtPrice',
  'costPrice',
  'stock',
  'status',
  'targetGender',
  'fabric',
  'fit',
  'description',
  'badge',
  'tags',
  'sizes',
  'colors',
  'images',
];

const parseCsvText = (rawText = '') => {
  const text = String(rawText || '').replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    const next = text[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      i += 1;
    } else if (ch === '\n' || ch === '\r') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }

  return rows.filter((r) => r.some((c) => String(c || '').trim().length > 0));
};

const safeJsonParse = (val, fallback = {}) => {
  if (!val) return fallback;
  if (typeof val === 'object') return val;
  try {
    const parsed = JSON.parse(String(val));
    return parsed && typeof parsed === 'object' ? parsed : fallback;
  } catch {
    return fallback;
  }
};

const normalizeMediaMap = (rawMap = {}) => {
  const map = new Map();
  if (!rawMap || typeof rawMap !== 'object') return map;

  for (const [key, value] of Object.entries(rawMap)) {
    if (!value) continue;
    const normKey = String(key).trim().toLowerCase();
    const record = typeof value === 'string'
      ? { url: value.trim(), publicId: null, storageProvider: null, format: null }
      : {
          url: String(value.url || '').trim(),
          publicId: value.publicId ? String(value.publicId).trim() : null,
          storageProvider: value.storageProvider || null,
          format: value.format || null,
        };

    if (!record.url) continue;
    map.set(normKey, record);
    const base = path.basename(normKey);
    if (base && !map.has(base)) {
      map.set(base, record);
    }
  }

  return map;
};

const resolveRowImages = ({ rawImagesCell, rowOverride, mediaMap }) => {
  const warnings = [];
  const resolved = [];

  if (Array.isArray(rowOverride) && rowOverride.length > 0) {
    for (const item of rowOverride) {
      if (typeof item === 'string' && item.trim()) {
        resolved.push({ url: item.trim(), publicId: null, storageProvider: null, format: null });
      } else if (item && typeof item === 'object' && item.url) {
        resolved.push({
          url: String(item.url).trim(),
          publicId: item.publicId ? String(item.publicId).trim() : null,
          storageProvider: item.storageProvider || null,
          format: item.format || null,
        });
      }
    }
    return { images: resolved, warnings };
  }

  const tokens = String(rawImagesCell || '')
    .split(/[|;,]/)
    .map((t) => t.trim())
    .filter(Boolean);

  for (const token of tokens) {
    if (/^(https?:\/\/|\/uploads\/)/i.test(token)) {
      resolved.push({ url: token, publicId: null, storageProvider: null, format: null });
      continue;
    }
    const lower = token.toLowerCase();
    const base = path.basename(lower);
    const matched = mediaMap.get(lower) || mediaMap.get(base);
    if (matched) {
      resolved.push(matched);
    } else {
      warnings.push(`Image "${token}" has not been uploaded yet (skipped unless attached)`);
    }
  }

  return { images: resolved, warnings };
};

const buildVariantsForRow = ({ sku, stock, sizesRaw, colorsRaw }) => {
  const sizes = String(sizesRaw || '')
    .split(/[|;,]/)
    .map((s) => s.trim())
    .filter(Boolean);
  const colors = String(colorsRaw || '')
    .split(/[|;,]/)
    .map((c) => c.trim())
    .filter(Boolean);

  if (sizes.length === 0 && colors.length === 0) return [];

  const sizeList = sizes.length > 0 ? sizes : ['Free Size'];
  const colorList = colors.length > 0 ? colors : ['Default'];
  const combos = [];
  for (const sz of sizeList) {
    for (const col of colorList) {
      combos.push({ size: sz, color: col });
    }
  }

  const totalStock = Math.max(0, Number.parseInt(stock, 10) || 0);
  const baseQty = Math.floor(totalStock / combos.length);
  let remainder = totalStock % combos.length;

  return combos.map((combo, idx) => {
    const qty = baseQty + (remainder > 0 ? 1 : 0);
    if (remainder > 0) remainder -= 1;
    const varSuffix = `${slugify(combo.size).slice(0, 6)}-${slugify(combo.color).slice(0, 6)}-${idx + 1}`.toUpperCase();
    return {
      size: combo.size,
      color: combo.color,
      sku: `${sku}-${varSuffix}`.slice(0, 80),
      stock: qty,
    };
  });
};

const evaluateBulkRows = async (
  rawEntries = [],
  { categoryOverrides = {}, rowImageOverrides = {}, uploadedMediaMap = {} } = {}
) => {
  const [categories, existingProducts] = await Promise.all([
    prisma.category.findMany({
      where: { isActive: true },
      select: { id: true, name: true, slug: true },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    }),
    prisma.product.findMany({
      select: { sku: true, slug: true },
    }),
  ]);

  const existingSkus = new Set(existingProducts.map((p) => p.sku.toLowerCase()));
  const seenBatchSkus = new Set();
  const mediaMap = normalizeMediaMap(uploadedMediaMap);

  const catById = new Map(categories.map((c) => [c.id, c]));
  const catByName = new Map(categories.map((c) => [c.name.toLowerCase(), c]));
  const catBySlug = new Map(categories.map((c) => [c.slug.toLowerCase(), c]));

  const evaluatedRows = [];
  let validCount = 0;
  let warningCount = 0;
  let errorCount = 0;
  let importableCount = 0;

  for (const entry of rawEntries) {
    const rowNumber = entry.rowNumber;
    const raw = entry.raw || {};
    const errors = [];
    const warnings = [];

    const sku = String(raw.sku || '').trim();
    const name = String(raw.name || '').trim();
    const priceNum = Number(raw.price);
    const compareAtNum =
      raw.compareAtPrice !== undefined && raw.compareAtPrice !== '' ? Number(raw.compareAtPrice) : null;
    const costNum =
      raw.costPrice !== undefined && raw.costPrice !== '' ? Number(raw.costPrice) : null;
    const stockNum =
      raw.stock !== undefined && raw.stock !== '' ? Number.parseInt(raw.stock, 10) : 0;

    if (!sku) errors.push('Missing required SKU');
    if (name.length < 2) errors.push('Product name must be at least 2 characters');
    if (!Number.isFinite(priceNum) || priceNum < 0) errors.push('Invalid selling price');
    if (Number.isNaN(stockNum) || stockNum < 0) errors.push('Stock must be a non-negative integer');

    if (sku) {
      const skuLower = sku.toLowerCase();
      if (existingSkus.has(skuLower)) {
        errors.push(`SKU "${sku}" already exists in catalog`);
      } else if (seenBatchSkus.has(skuLower)) {
        errors.push(`Duplicate SKU "${sku}" inside uploaded file`);
      } else {
        seenBatchSkus.add(skuLower);
      }
    }

    const overrideCatId = categoryOverrides[String(rowNumber)];
    const catInput = String(raw.categoryId || raw.category || '').trim();
    const resolvedCategory =
      (overrideCatId ? catById.get(overrideCatId) : null) ||
      catById.get(catInput) ||
      catByName.get(catInput.toLowerCase()) ||
      catBySlug.get(slugify(catInput)) ||
      null;

    if (!resolvedCategory) {
      errors.push(`Category "${catInput || '(empty)'}" not mapped to an existing store category`);
    }

    const { images, warnings: imgWarnings } = resolveRowImages({
      rawImagesCell: raw.images,
      rowOverride: rowImageOverrides[String(rowNumber)],
      mediaMap,
    });
    warnings.push(...imgWarnings);

    const variants = buildVariantsForRow({
      sku: sku || `ROW${rowNumber}`,
      stock: stockNum,
      sizesRaw: raw.sizes,
      colorsRaw: raw.colors,
    });

    const status = ['Published', 'Draft', 'Archived'].includes(String(raw.status || '').trim())
      ? String(raw.status).trim()
      : 'Published';

    const validationStatus =
      errors.length > 0 ? 'error' : warnings.length > 0 ? 'warning' : 'valid';

    if (validationStatus === 'error') {
      errorCount += 1;
    } else if (validationStatus === 'warning') {
      warningCount += 1;
      importableCount += 1;
    } else {
      validCount += 1;
      importableCount += 1;
    }

    evaluatedRows.push({
      rowNumber,
      raw,
      validationStatus,
      errors,
      warnings,
      normalized: {
        sku,
        name,
        categoryId: resolvedCategory?.id || null,
        brand: String(raw.brand || '').trim() || null,
        price: Number.isFinite(priceNum) ? priceNum : 0,
        compareAtPrice: Number.isFinite(compareAtNum) ? compareAtNum : null,
        costPrice: Number.isFinite(costNum) ? costNum : null,
        stock: Number.isFinite(stockNum) ? stockNum : 0,
        status,
        targetGender: String(raw.targetGender || '').trim() || null,
        fabric: String(raw.fabric || '').trim() || null,
        fit: String(raw.fit || '').trim() || null,
        description: String(raw.description || '').trim() || null,
        badge: String(raw.badge || '').trim() || null,
        tags: String(raw.tags || '')
          .split(/[|;,]/)
          .map((t) => t.trim())
          .filter(Boolean),
        images,
        variants,
      },
      preview: {
        sku,
        name: name || 'Untitled Row',
        price: Number.isFinite(priceNum) ? priceNum : 0,
        compareAtPrice: Number.isFinite(compareAtNum) ? compareAtNum : null,
        stock: Number.isFinite(stockNum) ? stockNum : 0,
        status,
        targetGender: String(raw.targetGender || '').trim() || null,
        categoryInput: catInput,
        categoryResolved: resolvedCategory,
        categoryCandidates: categories.slice(0, 5),
        variantsCount: variants.length,
        sizes: Array.from(new Set(variants.map((v) => v.size))),
        colors: Array.from(new Set(variants.map((v) => v.color))),
        images: images.map((i) => i.url),
        imageCount: images.length,
      },
    });
  }

  const cloudStatus = getCloudinaryStatus();

  return {
    totalRows: evaluatedRows.length,
    validCount,
    warningCount,
    errorCount,
    importableCount,
    storage: {
      cloudinaryActive: cloudStatus.configured,
      cloudinaryEnabled: cloudStatus.configured,
      folder: cloudStatus.folder,
    },
    categories,
    rows: evaluatedRows,
  };
};

export const getBulkMeta = async () => {
  const categories = await prisma.category.findMany({
    where: { isActive: true },
    select: { id: true, name: true, slug: true },
    orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
  });
  const cloudStatus = getCloudinaryStatus();

  return {
    storage: {
      cloudinaryActive: cloudStatus.configured,
      cloudinaryEnabled: cloudStatus.configured,
      folder: cloudStatus.folder,
    },
    categories,
    supportedFormats: ['csv'],
  };
};

export const getBulkTemplateCsv = async () => {
  const categories = await prisma.category.findMany({
    where: { isActive: true },
    select: { name: true },
    orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    take: 1,
  });
  const sampleCategory = categories[0]?.name || "Women's Ethnic";
  const sampleRow = [
    'LP-BULK-001',
    'Chanderi Silk Kurta Set',
    sampleCategory,
    'La Primorà',
    '2499',
    '3499',
    '1100',
    '30',
    'Published',
    'women',
    'Chanderi Silk',
    'Regular',
    'Handcrafted festive kurta set',
    'New Arrival',
    'ethnic|festive',
    'S|M|L',
    'Ruby Red',
    'sample-kurta.jpg',
  ];

  const escapeCsv = (val) => {
    const s = String(val ?? '');
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };

  return `${CSV_HEADERS.join(',')}\n${sampleRow.map(escapeCsv).join(',')}\n`;
};

export const previewBulkSpreadsheet = async (file, body = {}) => {
  if (!file || !Buffer.isBuffer(file.buffer)) {
    throw new ApiError(400, 'Spreadsheet file is required', { code: 'NO_FILE_UPLOADED' });
  }

  const ext = path.extname(String(file.originalname || '')).toLowerCase();
  if (ext !== '.csv') {
    throw new ApiError(
      400,
      'Please upload a CSV (.csv) spreadsheet (Excel .xlsx binary parser is not enabled on this server).',
      { code: 'UNSUPPORTED_BULK_FORMAT' }
    );
  }

  const matrix = parseCsvText(file.buffer.toString('utf8'));
  if (matrix.length < 2) {
    throw new ApiError(400, 'CSV file must contain a header row and at least one product row', {
      code: 'EMPTY_SPREADSHEET',
    });
  }

  const headers = matrix[0].map((h) => String(h || '').trim());
  const rawEntries = matrix.slice(1).map((cells, idx) => {
    const raw = {};
    headers.forEach((header, colIdx) => {
      if (header) raw[header] = cells[colIdx] !== undefined ? String(cells[colIdx]).trim() : '';
    });
    return { rowNumber: idx + 2, raw };
  });

  return evaluateBulkRows(rawEntries, {
    categoryOverrides: safeJsonParse(body.categoryOverrides, {}),
    rowImageOverrides: safeJsonParse(body.rowImageOverrides, {}),
    uploadedMediaMap: safeJsonParse(body.uploadedMediaMap, {}),
  });
};

export const previewBulkRows = async (body = {}) => {
  const rawEntries = Array.isArray(body.rows) ? body.rows : [];
  return evaluateBulkRows(rawEntries, {
    categoryOverrides: body.categoryOverrides || {},
    rowImageOverrides: body.rowImageOverrides || {},
    uploadedMediaMap: body.uploadedMediaMap || {},
  });
};

export const importBulkProducts = async (body = {}, actorUser = null) => {
  const rawEntries = Array.isArray(body.rows) ? body.rows : [];
  if (rawEntries.length === 0) {
    throw new ApiError(400, 'No rows provided for bulk import', { code: 'EMPTY_IMPORT' });
  }

  const evaluated = await evaluateBulkRows(rawEntries, {
    categoryOverrides: body.categoryOverrides || {},
    rowImageOverrides: body.rowImageOverrides || {},
    uploadedMediaMap: body.uploadedMediaMap || {},
  });

  let imported = 0;
  let failed = 0;
  let skipped = 0;
  let duplicates = 0;
  const importedProducts = [];
  const errors = [];
  const results = [];
  const errorCsvRows = ['rowNumber,sku,name,reason'];

  for (const row of evaluated.rows) {
    if (row.validationStatus === 'error') {
      const reason = row.errors.join('; ');
      let statusLabel = 'skipped';
      if (reason.toLowerCase().includes('already exists') || reason.toLowerCase().includes('duplicate')) {
        duplicates += 1;
        statusLabel = 'duplicate';
      } else {
        skipped += 1;
      }
      errors.push({
        rowNumber: row.rowNumber,
        sku: row.normalized.sku,
        name: row.normalized.name,
        status: statusLabel,
        reason,
      });
      results.push({
        rowNumber: row.rowNumber,
        sku: row.normalized.sku,
        status: 'skipped',
        errors: row.errors,
      });
      errorCsvRows.push(
        `${row.rowNumber},"${row.normalized.sku.replace(/"/g, '""')}","${row.normalized.name.replace(/"/g, '""')}","${reason.replace(/"/g, '""')}"`
      );
      continue;
    }

    try {
      const created = await productService.createProduct(row.normalized, actorUser);
      imported += 1;
      importedProducts.push({
        id: created.id,
        name: created.name,
        sku: created.sku,
        category: created.category,
        price: created.price,
        stock: created.stock,
        variantsCount: created.variants?.length || 0,
        status: created.status,
        imageCount: created.imageRecords?.length || 0,
      });
      results.push({
        rowNumber: row.rowNumber,
        sku: created.sku,
        productId: created.id,
        imageCount: created.imageRecords?.length || 0,
        status: 'imported',
      });
    } catch (err) {
      let statusLabel = 'failed';
      if (err?.code === 'PRODUCT_EXISTS') {
        duplicates += 1;
        statusLabel = 'duplicate';
      } else {
        failed += 1;
      }
      const msg = err?.message || 'Import failed';
      errors.push({
        rowNumber: row.rowNumber,
        sku: row.normalized.sku,
        name: row.normalized.name,
        status: statusLabel,
        reason: msg,
      });
      results.push({
        rowNumber: row.rowNumber,
        sku: row.normalized.sku,
        status: 'failed',
        errors: [msg],
      });
      errorCsvRows.push(
        `${row.rowNumber},"${row.normalized.sku.replace(/"/g, '""')}","${row.normalized.name.replace(/"/g, '""')}","${msg.replace(/"/g, '""')}"`
      );
    }
  }

  return {
    summary: {
      total: evaluated.totalRows,
      imported,
      failed,
      skipped,
      duplicates,
    },
    importedProducts,
    errors,
    results,
    errorReportCsv: errorCsvRows.length > 1 ? errorCsvRows.join('\n') : '',
  };
};
