import fs from 'node:fs/promises';
import path from 'node:path';
import { prisma } from '../config/database.js';
import { ApiError } from '../utils/ApiError.js';
import {
  BULK_MAX_ROWS,
  buildSafeCsv,
  parseBulkSpreadsheetFile,
} from '../utils/bulkSpreadsheet.js';
import { PRODUCT_STATUSES } from '../utils/constants.js';
import { slugify } from '../utils/formatters.js';
import { recordAuditLog } from './audit.service.js';
import {
  getCloudinarySettingsStatus,
  resolveActiveCloudinaryCredentials,
} from './cloudinary.service.js';
import { createProduct, isValidImageRef } from './product.service.js';

const DEFAULT_BATCH_SIZE = 20;
const IDEMPOTENCY_TTL_MS = 10 * 60 * 1000;
const MAX_IDEMPOTENCY_ENTRIES = 200;
const importIdempotencyCache = new Map();

const TARGET_GENDER_MAP = new Map([
  ['women', 'women'],
  ['woman', 'women'],
  ['female', 'women'],
  ['ladies', 'women'],
  ['men', 'men'],
  ['man', 'men'],
  ['male', 'men'],
  ['gents', 'men'],
  ['girls', 'girls'],
  ['girl', 'girls'],
  ['boys', 'boys'],
  ['boy', 'boys'],
  ['kids_boy', 'kids_boy'],
  ['kids boy', 'kids_boy'],
  ['kids-boy', 'kids_boy'],
  ['boy kids', 'kids_boy'],
  ['kids_girl', 'kids_girl'],
  ['kids girl', 'kids_girl'],
  ['kids-girl', 'kids_girl'],
  ['girl kids', 'kids_girl'],
  ['unisex', 'unisex'],
]);

const safeUnlink = async (filePath) => {
  if (!filePath) return;
  try {
    await fs.unlink(filePath);
  } catch {
    // Ignore missing temp cleanup errors
  }
};

const pruneIdempotencyCache = () => {
  const now = Date.now();
  for (const [k, entry] of importIdempotencyCache.entries()) {
    if (now - entry.createdAt > IDEMPOTENCY_TTL_MS) {
      importIdempotencyCache.delete(k);
    }
  }
  while (importIdempotencyCache.size > MAX_IDEMPOTENCY_ENTRIES) {
    const oldestKey = importIdempotencyCache.keys().next().value;
    if (!oldestKey) break;
    importIdempotencyCache.delete(oldestKey);
  }
};

const parseBooleanInput = (raw, defaultValue) => {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return { ok: true, value: defaultValue };
  }
  if (typeof raw === 'boolean') {
    return { ok: true, value: raw };
  }
  const norm = String(raw).trim().toLowerCase();
  if (['true', 'yes', 'y', '1'].includes(norm)) return { ok: true, value: true };
  if (['false', 'no', 'n', '0'].includes(norm)) return { ok: true, value: false };
  return { ok: false, error: `Invalid boolean value "${raw}" (expected true or false)` };
};

const parseNumberInput = (
  raw,
  { required = false, nonNegative = true, integer = false, min = null, max = null, label }
) => {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    if (required) return { ok: false, error: `${label} is required` };
    return { ok: true, value: null };
  }
  const cleaned = String(raw).trim().replace(/^₹\s*/, '').replace(/,/g, '');
  const num = Number(cleaned);
  if (!Number.isFinite(num)) {
    return { ok: false, error: `${label} must be a valid number` };
  }
  if (nonNegative && num < 0) {
    return { ok: false, error: `${label} cannot be negative` };
  }
  if (integer && !Number.isInteger(num)) {
    return { ok: false, error: `${label} must be a whole integer` };
  }
  if (min !== null && num < min) {
    return { ok: false, error: `${label} must be at least ${min}` };
  }
  if (max !== null && num > max) {
    return { ok: false, error: `${label} cannot exceed ${max}` };
  }
  return { ok: true, value: num };
};

const parseListField = (raw) => {
  if (Array.isArray(raw)) {
    return raw.map((item) => String(item || '').trim()).filter(Boolean);
  }
  const text = String(raw ?? '').trim();
  if (!text) return [];
  if (text.startsWith('[')) {
    try {
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed)) {
        return parsed.map((item) => String(item || '').trim()).filter(Boolean);
      }
    } catch {
      // Fallback to delimiter parsing below if malformed JSON
    }
  }
  return text
    .split(/\s*[,|]\s*/)
    .map((s) => s.trim())
    .filter(Boolean);
};

const splitImageRefs = (raw) => {
  if (Array.isArray(raw)) {
    return raw.map((item) => (typeof item === 'string' ? item.trim() : item)).filter(Boolean);
  }
  const text = String(raw ?? '').trim();
  if (!text) return [];
  if (text.startsWith('[')) {
    try {
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed)) {
        return parsed.filter(Boolean);
      }
    } catch {
      // Invalid JSON handled cleanly as error in caller if needed
    }
  }
  return text
    .split(/\s*\|\s*|\r?\n|\s*,\s*(?=(?:https?:\/\/|\/uploads\/|uploads\/|[a-zA-Z0-9._-]+\.(?:jpe?g|png|webp)))/i)
    .map((s) => s.trim())
    .filter(Boolean);
};

const normalizeStatus = (raw) => {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return { ok: true, value: 'Draft' };
  const match = PRODUCT_STATUSES.find((s) => s.toLowerCase() === trimmed.toLowerCase());
  if (!match) {
    return {
      ok: false,
      error: `Invalid status "${trimmed}". Allowed values: ${PRODUCT_STATUSES.join(', ')}`,
    };
  }
  return { ok: true, value: match };
};

const normalizeTargetGender = (raw) => {
  const trimmed = String(raw ?? '').trim().toLowerCase();
  if (!trimmed) return { ok: true, value: null };
  const mapped = TARGET_GENDER_MAP.get(trimmed);
  if (!mapped) {
    return {
      ok: false,
      error: `Invalid targetGender "${raw}". Allowed: women, men, girls, boys, kids_boy, kids_girl, unisex`,
    };
  }
  return { ok: true, value: mapped };
};

const resolveCategoryStrictly = ({
  rawCategoryId,
  rawCategory,
  rawSubcategory,
  overrideCategoryId,
  categories,
}) => {
  const byId = new Map(categories.map((c) => [c.id, c]));

  if (overrideCategoryId) {
    const matched = byId.get(String(overrideCategoryId).trim());
    if (matched) {
      return { status: 'resolved', category: matched, ambiguous: false, candidates: [] };
    }
    return {
      status: 'error',
      ambiguous: false,
      candidates: [],
      error: `Selected override category ID "${overrideCategoryId}" does not exist.`,
    };
  }

  const cleanId = String(rawCategoryId || '').trim();
  if (cleanId) {
    const matched = byId.get(cleanId);
    if (matched) {
      return { status: 'resolved', category: matched, ambiguous: false, candidates: [] };
    }
    return {
      status: 'error',
      ambiguous: false,
      candidates: categories.slice(0, 12),
      error: `Category ID "${cleanId}" was not found in existing store categories.`,
    };
  }

  const catName = String(rawCategory || '').trim();
  const subName = String(rawSubcategory || '').trim();

  if (!catName && !subName) {
    return {
      status: 'error',
      ambiguous: false,
      candidates: categories.slice(0, 12),
      error: 'Category is required (provide an existing categoryId or category name).',
    };
  }

  const normCat = catName.toLowerCase();
  const slugCat = slugify(catName);
  const normSub = subName.toLowerCase();
  const slugSub = slugify(subName);

  // 1. If subcategory provided, check child categories matching subcategory under parent category
  if (subName) {
    const subExactMatches = categories.filter(
      (c) => c.name.toLowerCase() === normSub || c.slug.toLowerCase() === slugSub
    );

    if (subExactMatches.length === 1) {
      const candidate = subExactMatches[0];
      if (
        !catName ||
        candidate.parent?.name?.toLowerCase() === normCat ||
        candidate.parent?.slug?.toLowerCase() === slugCat
      ) {
        return { status: 'resolved', category: candidate, ambiguous: false, candidates: [] };
      }
    }

    if (subExactMatches.length > 1) {
      const parentFiltered = subExactMatches.filter(
        (c) =>
          c.parent?.name?.toLowerCase() === normCat ||
          c.parent?.slug?.toLowerCase() === slugCat
      );
      if (parentFiltered.length === 1) {
        return { status: 'resolved', category: parentFiltered[0], ambiguous: false, candidates: [] };
      }
      return {
        status: 'ambiguous',
        ambiguous: true,
        candidates: parentFiltered.length > 0 ? parentFiltered : subExactMatches,
        error: `Subcategory "${subName}" matches multiple categories. Please select the exact category.`,
      };
    }
  }

  // 2. Check exact case-insensitive name or slug match on category
  const exactMatches = categories.filter(
    (c) => c.name.toLowerCase() === normCat || c.slug.toLowerCase() === slugCat
  );
  if (exactMatches.length === 1) {
    return { status: 'resolved', category: exactMatches[0], ambiguous: false, candidates: [] };
  }
  if (exactMatches.length > 1) {
    return {
      status: 'ambiguous',
      ambiguous: true,
      candidates: exactMatches,
      error: `Category "${catName}" is ambiguous across multiple catalog entries.`,
    };
  }

  // 3. Check partial/keyword candidates to flag ambiguity clearly instead of auto-creating duplicates
  const keywordTokens = Array.from(
    new Set(
      `${catName} ${subName}`
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((t) => t.length >= 3)
    )
  );
  const partialMatches = categories.filter((c) => {
    const hay = `${c.name} ${c.slug} ${c.parent?.name || ''}`.toLowerCase();
    return keywordTokens.some((token) => hay.includes(token));
  });

  if (partialMatches.length > 0) {
    return {
      status: 'ambiguous',
      ambiguous: true,
      candidates: partialMatches,
      error: `Category "${subName ? `${catName} > ${subName}` : catName}" did not match an exact category. Please select a store category before importing.`,
    };
  }

  return {
    status: 'error',
    ambiguous: false,
    candidates: categories.slice(0, 12),
    error: `Category "${catName}" does not exist in store categories. Do not use unmapped names.`,
  };
};

const resolveVariants = ({
  rawVariants,
  rawSizes,
  rawColors,
  productSku,
  parsedStock,
  existingDbVariantSkus,
  seenFileVariantSkus,
}) => {
  const warnings = [];
  const errors = [];
  const variants = [];

  const trimmedVariantsText =
    typeof rawVariants === 'string'
      ? rawVariants.trim()
      : Array.isArray(rawVariants)
      ? JSON.stringify(rawVariants)
      : '';

  if (trimmedVariantsText) {
    let parsedArray = rawVariants;
    if (typeof rawVariants === 'string') {
      try {
        parsedArray = JSON.parse(trimmedVariantsText);
      } catch {
        errors.push('Invalid variants JSON format. Expected a JSON array of variant objects.');
        return { variants: [], finalStock: parsedStock, errors, warnings };
      }
    }

    if (!Array.isArray(parsedArray)) {
      errors.push('Variants must be a JSON array.');
      return { variants: [], finalStock: parsedStock, errors, warnings };
    }

    const pairSet = new Set();
    for (let idx = 0; idx < parsedArray.length; idx += 1) {
      const v = parsedArray[idx];
      if (!v || typeof v !== 'object') {
        errors.push(`Variant #${idx + 1} must be an object.`);
        continue;
      }

      const size = String(v.size || 'Free Size').trim().slice(0, 40);
      const color = String(v.color || 'Default').trim().slice(0, 60);
      const vSku = String(v.sku || '').trim();
      if (!vSku) {
        errors.push(`Variant #${idx + 1} (${size}/${color}) is missing a SKU.`);
        continue;
      }
      if (vSku.length > 80) {
        errors.push(`Variant SKU "${vSku}" exceeds 80 characters.`);
        continue;
      }

      const pairKey = `${size.toLowerCase()}::${color.toLowerCase()}`;
      if (pairSet.has(pairKey)) {
        errors.push(`Duplicate size/color variant "${size} / ${color}" in same product.`);
        continue;
      }
      pairSet.add(pairKey);

      const stockCheck = parseNumberInput(v.stock ?? 0, {
        required: true,
        nonNegative: true,
        integer: true,
        label: `Variant ${vSku} stock`,
      });
      if (!stockCheck.ok) {
        errors.push(stockCheck.error);
        continue;
      }

      const priceCheck = parseNumberInput(v.price ?? v.priceOverride, {
        required: false,
        nonNegative: true,
        label: `Variant ${vSku} price`,
      });
      if (!priceCheck.ok) {
        errors.push(priceCheck.error);
        continue;
      }

      const normVSku = vSku.toLowerCase();
      if (existingDbVariantSkus.has(normVSku)) {
        errors.push(`Variant SKU "${vSku}" already exists in catalog.`);
        continue;
      }
      if (seenFileVariantSkus.has(normVSku)) {
        errors.push(`Duplicate variant SKU "${vSku}" inside uploaded file.`);
        continue;
      }
      seenFileVariantSkus.add(normVSku);

      variants.push({
        size,
        color,
        sku: vSku,
        stock: stockCheck.value,
        ...(priceCheck.value !== null ? { price: priceCheck.value } : {}),
      });
    }

    if (variants.length > 0) {
      const variantSum = variants.reduce((sum, item) => sum + item.stock, 0);
      if (parsedStock !== null && parsedStock !== variantSum) {
        warnings.push(
          `Stock column (${parsedStock}) replaced by sum of variant stocks (${variantSum}).`
        );
      }
      return { variants, finalStock: variantSum, errors, warnings };
    }

    return { variants: [], finalStock: parsedStock ?? 0, errors, warnings };
  }

  // Generate variants cleanly from sizes & colors columns if present
  const sizes = parseListField(rawSizes);
  const colors = parseListField(rawColors);

  if (sizes.length > 0 || colors.length > 0) {
    const sizeList = sizes.length > 0 ? sizes : ['Free Size'];
    const colorList = colors.length > 0 ? colors : ['Default'];

    if (sizeList.length * colorList.length > 50) {
      errors.push('Size × color combinations exceed maximum of 50 variants per product.');
      return { variants: [], finalStock: parsedStock ?? 0, errors, warnings };
    }

    const totalCombinations = sizeList.length * colorList.length;
    const totalStock = parsedStock ?? 0;
    const baseStock = Math.floor(totalStock / totalCombinations);
    let remainder = totalStock % totalCombinations;

    for (const sz of sizeList) {
      for (const col of colorList) {
        const alloc = baseStock + (remainder > 0 ? 1 : 0);
        if (remainder > 0) remainder -= 1;

        const cleanSizeToken = sz.replace(/[^a-zA-Z0-9]/g, '').toUpperCase() || 'FS';
        const cleanColorToken = col.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 6) || 'DEF';
        const genSku = `${productSku}-${cleanSizeToken}-${cleanColorToken}`.slice(0, 80);
        const normGenSku = genSku.toLowerCase();

        if (existingDbVariantSkus.has(normGenSku)) {
          errors.push(`Generated variant SKU "${genSku}" already exists in catalog.`);
          continue;
        }
        if (seenFileVariantSkus.has(normGenSku)) {
          errors.push(`Duplicate generated variant SKU "${genSku}" in file.`);
          continue;
        }
        seenFileVariantSkus.add(normGenSku);

        variants.push({
          size: sz.slice(0, 40),
          color: col.slice(0, 60),
          sku: genSku,
          stock: alloc,
        });
      }
    }

    return { variants, finalStock: totalStock, errors, warnings };
  }

  return { variants: [], finalStock: parsedStock ?? 0, errors, warnings };
};

export const getBulkUploadMetadata = async () => {
  const [categories, brands, storage] = await Promise.all([
    prisma.category.findMany({
      include: { parent: { select: { id: true, name: true, slug: true } } },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    }),
    prisma.brand.findMany({
      select: { id: true, name: true, slug: true },
      orderBy: { name: 'asc' },
    }),
    getCloudinarySettingsStatus(),
  ]);

  return {
    categories: categories.map((c) => ({
      id: c.id,
      name: c.name,
      slug: c.slug,
      isActive: c.isActive,
      parentId: c.parentId,
      parent: c.parent,
    })),
    brands,
    storage: {
      provider: storage.provider,
      cloudinaryConfigured: storage.configured,
      cloudinaryEnabled: storage.enabled,
      status: storage.status,
    },
    allowedStatuses: PRODUCT_STATUSES,
    allowedTargetGenders: ['women', 'men', 'girls', 'boys', 'kids_boy', 'kids_girl', 'unisex'],
    maxFileSizeBytes: 5 * 1024 * 1024,
    maxRows: BULK_MAX_ROWS,
  };
};

export const evaluateBulkRows = async ({
  parsedRows = [],
  uploadedMediaMap = {},
  categoryOverrides = {},
  rowImageOverrides = {},
} = {}) => {
  const [categories, existingProducts, existingVariants, storageCreds] = await Promise.all([
    prisma.category.findMany({
      include: { parent: { select: { id: true, name: true, slug: true } } },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    }),
    prisma.product.findMany({
      select: { id: true, sku: true, slug: true },
    }),
    prisma.productVariant.findMany({
      select: { id: true, sku: true },
    }),
    resolveActiveCloudinaryCredentials(),
  ]);

  const existingDbSkus = new Set(existingProducts.map((p) => p.sku.trim().toLowerCase()));
  const existingDbSlugs = new Set(existingProducts.map((p) => p.slug.trim().toLowerCase()));
  const existingDbVariantSkus = new Set(existingVariants.map((v) => v.sku.trim().toLowerCase()));

  const mediaLookup = new Map();
  for (const [key, val] of Object.entries(uploadedMediaMap || {})) {
    if (key && val) {
      mediaLookup.set(String(key).trim().toLowerCase(), val);
    }
  }

  const seenFileSkus = new Set();
  const seenFileSlugs = new Set();
  const seenFileVariantSkus = new Set();

  const evaluatedRows = [];
  let validCount = 0;
  let warningCount = 0;
  let errorCount = 0;

  for (let i = 0; i < parsedRows.length; i += 1) {
    const entry = parsedRows[i];
    const rowNumber = Number(entry.rowNumber || i + 2);
    const raw = entry.raw || entry;
    const errors = [];
    const warnings = [];
    let isDuplicate = false;

    const name = String(raw.name || '').trim();
    const sku = String(raw.sku || '').trim();

    if (!name || name.length < 2) {
      errors.push('Product name is required (at least 2 characters).');
    } else if (name.length > 200) {
      errors.push('Product name cannot exceed 200 characters.');
    }

    if (!sku) {
      errors.push('SKU is required.');
    } else if (sku.length > 80) {
      errors.push('SKU cannot exceed 80 characters.');
    } else {
      const normSku = sku.toLowerCase();
      if (existingDbSkus.has(normSku)) {
        errors.push(`SKU "${sku}" already exists in the catalog.`);
        isDuplicate = true;
      } else if (seenFileSkus.has(normSku)) {
        errors.push(`Duplicate SKU "${sku}" found multiple times in this file.`);
        isDuplicate = true;
      } else {
        seenFileSkus.add(normSku);
      }
    }

    const customSlug = String(raw.slug || '').trim();
    const generatedSlug = slugify(customSlug || `${name}-${sku}`);
    if (generatedSlug) {
      const normSlug = generatedSlug.toLowerCase();
      if (existingDbSlugs.has(normSlug)) {
        errors.push(`Generated slug "${generatedSlug}" already exists in the catalog.`);
        isDuplicate = true;
      } else if (seenFileSlugs.has(normSlug)) {
        errors.push(`Duplicate slug "${generatedSlug}" within uploaded file.`);
        isDuplicate = true;
      } else {
        seenFileSlugs.add(normSlug);
      }
    }

    const categoryResult = resolveCategoryStrictly({
      rawCategoryId: raw.categoryId,
      rawCategory: raw.category,
      rawSubcategory: raw.subcategory,
      overrideCategoryId: categoryOverrides?.[rowNumber] || categoryOverrides?.[String(rowNumber)],
      categories,
    });

    if (categoryResult.status !== 'resolved') {
      errors.push(categoryResult.error);
    }

    const priceCheck = parseNumberInput(raw.price, {
      required: true,
      nonNegative: true,
      label: 'Price',
    });
    if (!priceCheck.ok) errors.push(priceCheck.error);

    const comparePriceCheck = parseNumberInput(raw.compareAtPrice, {
      required: false,
      nonNegative: true,
      label: 'Compare-at price',
    });
    if (!comparePriceCheck.ok) errors.push(comparePriceCheck.error);
    if (
      priceCheck.ok &&
      comparePriceCheck.ok &&
      comparePriceCheck.value !== null &&
      comparePriceCheck.value > 0 &&
      comparePriceCheck.value < priceCheck.value
    ) {
      warnings.push(
        `Compare-at price (${comparePriceCheck.value}) is lower than selling price (${priceCheck.value}).`
      );
    }

    const costPriceCheck = parseNumberInput(raw.costPrice, {
      required: false,
      nonNegative: true,
      label: 'Cost price',
    });
    if (!costPriceCheck.ok) errors.push(costPriceCheck.error);

    const taxPercentCheck = parseNumberInput(raw.taxPercent, {
      required: false,
      nonNegative: true,
      min: 0,
      max: 100,
      label: 'Tax percentage',
    });
    if (!taxPercentCheck.ok) errors.push(taxPercentCheck.error);

    const stockCheck = parseNumberInput(raw.stock, {
      required: false,
      nonNegative: true,
      integer: true,
      label: 'Stock',
    });
    if (!stockCheck.ok) errors.push(stockCheck.error);

    const lowStockCheck = parseNumberInput(raw.lowStockThreshold, {
      required: false,
      nonNegative: true,
      integer: true,
      label: 'Low stock threshold',
    });
    if (!lowStockCheck.ok) errors.push(lowStockCheck.error);

    const statusCheck = normalizeStatus(raw.status);
    if (!statusCheck.ok) errors.push(statusCheck.error);

    const genderCheck = normalizeTargetGender(raw.targetGender);
    if (!genderCheck.ok) errors.push(genderCheck.error);

    const freeShipCheck = parseBooleanInput(raw.freeShipping, true);
    if (!freeShipCheck.ok) errors.push(`freeShipping: ${freeShipCheck.error}`);

    const flashSaleCheck = parseBooleanInput(raw.flashSale, false);
    if (!flashSaleCheck.ok) errors.push(`flashSale: ${flashSaleCheck.error}`);

    const onSaleCheck = parseBooleanInput(raw.onSale, false);
    if (!onSaleCheck.ok) errors.push(`onSale: ${onSaleCheck.error}`);

    const featuredCheck = parseBooleanInput(raw.featured, false);
    if (!featuredCheck.ok) errors.push(`featured: ${featuredCheck.error}`);

    const variantRes = resolveVariants({
      rawVariants: raw.variants,
      rawSizes: raw.sizes,
      rawColors: raw.colors,
      productSku: sku || `ROW-${rowNumber}`,
      parsedStock: stockCheck.ok ? stockCheck.value : 0,
      existingDbVariantSkus,
      seenFileVariantSkus,
    });
    errors.push(...variantRes.errors);
    warnings.push(...variantRes.warnings);

    // Resolve Images (supports override from UI upload, uploadedMediaMap filename lookup, valid URLs & /uploads/)
    const rowOverrideImgs =
      rowImageOverrides?.[rowNumber] || rowImageOverrides?.[String(rowNumber)] || null;
    const rawImageRefs = Array.isArray(rowOverrideImgs)
      ? rowOverrideImgs
      : splitImageRefs(raw.images);

    const resolvedImages = [];
    for (const ref of rawImageRefs) {
      if (typeof ref === 'object' && ref !== null && ref.url) {
        if (!isValidImageRef(ref.url)) {
          errors.push(`Invalid image URL "${ref.url}".`);
        } else {
          resolvedImages.push(ref);
        }
        continue;
      }

      const strRef = String(ref || '').trim();
      if (!strRef) continue;

      if (strRef.startsWith('data:')) {
        errors.push('Base64 data URLs are not allowed in bulk upload. Provide URL or upload file.');
        continue;
      }

      if (isValidImageRef(strRef)) {
        resolvedImages.push(strRef);
        continue;
      }

      const baseLookup = mediaLookup.get(path.basename(strRef).toLowerCase()) || mediaLookup.get(strRef.toLowerCase());
      if (baseLookup?.url && isValidImageRef(baseLookup.url)) {
        resolvedImages.push({
          url: baseLookup.url,
          publicId: baseLookup.publicId || null,
          storageProvider: baseLookup.storageProvider || null,
        });
      } else {
        errors.push(
          `Image "${strRef}" is not a valid URL (/uploads/... or https://...) and no matching uploaded image file was attached.`
        );
      }
    }

    if (resolvedImages.length === 0 && errors.length === 0) {
      warnings.push('No product images supplied — product will show neutral placeholder until uploaded.');
    }

    const rowValidationStatus =
      errors.length > 0 ? 'error' : warnings.length > 0 ? 'warning' : 'valid';

    if (rowValidationStatus === 'error') errorCount += 1;
    else if (rowValidationStatus === 'warning') warningCount += 1;
    else validCount += 1;

    const normalizedPayload = {
      name,
      sku,
      ...(customSlug ? { slug: customSlug } : {}),
      ...(String(raw.description || '').trim() ? { description: String(raw.description).trim() } : {}),
      ...(categoryResult.category ? { categoryId: categoryResult.category.id } : {}),
      ...(String(raw.brandId || '').trim() ? { brandId: String(raw.brandId).trim() } : {}),
      ...(String(raw.brand || '').trim() ? { brand: String(raw.brand).trim() } : {}),
      ...(genderCheck.ok && genderCheck.value ? { targetGender: genderCheck.value } : {}),
      ...(String(raw.fabric || '').trim() ? { fabric: String(raw.fabric).trim().slice(0, 80) } : {}),
      ...(String(raw.fit || '').trim() ? { fit: String(raw.fit).trim().slice(0, 80) } : {}),
      price: priceCheck.ok && priceCheck.value !== null ? priceCheck.value : 0,
      ...(comparePriceCheck.ok && comparePriceCheck.value !== null
        ? { compareAtPrice: comparePriceCheck.value }
        : {}),
      ...(costPriceCheck.ok && costPriceCheck.value !== null
        ? { costPrice: costPriceCheck.value }
        : {}),
      ...(taxPercentCheck.ok && taxPercentCheck.value !== null
        ? { taxPercent: taxPercentCheck.value }
        : {}),
      ...(String(raw.badge || '').trim() ? { badge: String(raw.badge).trim().slice(0, 60) } : {}),
      tags: parseListField(raw.tags),
      status: statusCheck.ok ? statusCheck.value : 'Draft',
      featured: featuredCheck.ok ? featuredCheck.value : false,
      flashSale: flashSaleCheck.ok ? flashSaleCheck.value : false,
      onSale: onSaleCheck.ok ? onSaleCheck.value : false,
      ...(String(raw.offerCategory || '').trim()
        ? { offerCategory: String(raw.offerCategory).trim().slice(0, 80) }
        : {}),
      ...(String(raw.weight || '').trim() ? { weight: String(raw.weight).trim().slice(0, 40) } : {}),
      ...(String(raw.dimensions || '').trim()
        ? { dimensions: String(raw.dimensions).trim().slice(0, 60) }
        : {}),
      ...(String(raw.deliveryDays || '').trim()
        ? { deliveryDays: String(raw.deliveryDays).trim().slice(0, 40) }
        : {}),
      freeShipping: freeShipCheck.ok ? freeShipCheck.value : true,
      lowStockThreshold:
        lowStockCheck.ok && lowStockCheck.value !== null ? lowStockCheck.value : 10,
      stock: variantRes.finalStock ?? 0,
      images: resolvedImages,
      variants: variantRes.variants,
    };

    const previewSizes = Array.from(
      new Set(variantRes.variants.map((v) => v.size).filter(Boolean))
    );
    const previewColors = Array.from(
      new Set(variantRes.variants.map((v) => v.color).filter(Boolean))
    );

    evaluatedRows.push({
      rowNumber,
      validationStatus: rowValidationStatus,
      isDuplicate,
      errors,
      warnings,
      raw,
      normalized: normalizedPayload,
      preview: {
        name: name || '(Missing Name)',
        sku: sku || '(Missing SKU)',
        categoryInput: String(
          raw.subcategory
            ? `${raw.category || ''} > ${raw.subcategory}`
            : raw.category || raw.categoryId || ''
        ).trim(),
        categoryResolved: categoryResult.category
          ? { id: categoryResult.category.id, name: categoryResult.category.name }
          : null,
        categoryStatus: categoryResult.status,
        categoryAmbiguous: categoryResult.ambiguous,
        categoryCandidates: categoryResult.candidates.map((c) => ({ id: c.id, name: c.name })),
        targetGender: genderCheck.value || null,
        brand: String(raw.brand || '').trim() || null,
        price: normalizedPayload.price,
        compareAtPrice: normalizedPayload.compareAtPrice ?? null,
        stock: normalizedPayload.stock,
        sizes: previewSizes,
        colors: previewColors,
        variantsCount: variantRes.variants.length,
        status: normalizedPayload.status,
        imageCount: resolvedImages.length,
        images: resolvedImages.map((img) => (typeof img === 'string' ? img : img.url)),
        imageStatus:
          resolvedImages.length > 0
            ? 'ready'
            : errors.some((e) => e.toLowerCase().includes('image'))
            ? 'error'
            : 'missing',
      },
    });
  }

  return {
    totalRows: evaluatedRows.length,
    validCount,
    warningCount,
    errorCount,
    importableCount: validCount + warningCount,
    storage: {
      provider: Boolean(storageCreds.configured && storageCreds.enabled) ? 'cloudinary' : 'local',
      cloudinaryActive: Boolean(storageCreds.configured && storageCreds.enabled),
    },
    categories: categories.map((c) => ({
      id: c.id,
      name: c.name,
      slug: c.slug,
      parent: c.parent,
    })),
    rows: evaluatedRows,
  };
};

export const previewBulkProductsFromFile = async ({
  file,
  uploadedMediaMap = {},
  categoryOverrides = {},
  rowImageOverrides = {},
}) => {
  try {
    const parsed = await parseBulkSpreadsheetFile(file);
    const evaluation = await evaluateBulkRows({
      parsedRows: parsed.rows,
      uploadedMediaMap,
      categoryOverrides,
      rowImageOverrides,
    });

    return {
      fileName: file.originalname,
      fileSize: file.size,
      fileType: parsed.fileType,
      ...evaluation,
    };
  } finally {
    await safeUnlink(file?.path);
  }
};

export const importBulkProducts = async (
  {
    file = null,
    rows = null,
    uploadedMediaMap = {},
    categoryOverrides = {},
    rowImageOverrides = {},
    idempotencyKey = null,
    batchSize = DEFAULT_BATCH_SIZE,
  },
  actorUser
) => {
  pruneIdempotencyCache();
  const cleanKey = idempotencyKey ? `${actorUser?.id || 'anon'}:${String(idempotencyKey).trim()}` : null;
  if (cleanKey && importIdempotencyCache.has(cleanKey)) {
    const cached = importIdempotencyCache.get(cleanKey);
    return {
      ...cached.result,
      deduplicated: true,
    };
  }

  let parsedRows = [];
  let sourceFileName = null;

  try {
    if (file) {
      sourceFileName = file.originalname;
      const parsed = await parseBulkSpreadsheetFile(file);
      parsedRows = parsed.rows;
    } else if (Array.isArray(rows) && rows.length > 0) {
      if (rows.length > BULK_MAX_ROWS) {
        throw new ApiError(
          400,
          `Bulk upload limit exceeded: maximum ${BULK_MAX_ROWS} products allowed per import.`,
          { code: 'BULK_ROW_LIMIT_EXCEEDED' }
        );
      }
      parsedRows = rows.map((r, idx) => ({
        rowNumber: Number(r.rowNumber || idx + 2),
        raw: r.raw || r,
      }));
    } else {
      throw new ApiError(400, 'Please upload a valid Excel/CSV file or provide product rows to import.', {
        code: 'NO_BULK_DATA',
      });
    }
  } finally {
    await safeUnlink(file?.path);
  }

  // Independent full backend validation on latest DB state
  const evaluation = await evaluateBulkRows({
    parsedRows,
    uploadedMediaMap,
    categoryOverrides,
    rowImageOverrides,
  });

  const safeBatchSize = Math.max(1, Math.min(Number(batchSize) || DEFAULT_BATCH_SIZE, 50));
  const importable = [];
  const errors = [];
  const importedProducts = [];

  let imported = 0;
  let failed = 0;
  let skipped = 0;
  let duplicates = 0;

  for (const row of evaluation.rows) {
    if (row.validationStatus === 'error') {
      if (row.isDuplicate) {
        duplicates += 1;
      } else {
        skipped += 1;
      }
      errors.push({
        rowNumber: row.rowNumber,
        sku: row.preview.sku,
        name: row.preview.name,
        status: row.isDuplicate ? 'duplicate' : 'skipped',
        reason: row.errors.join(' | '),
      });
    } else {
      importable.push(row);
    }
  }

  // Process valid rows in controlled batches using per-product DB transactions
  for (let start = 0; start < importable.length; start += safeBatchSize) {
    const batch = importable.slice(start, start + safeBatchSize);

    for (const row of batch) {
      try {
        const created = await createProduct(row.normalized, actorUser, {
          allowAutoCreateCategory: false,
        });
        imported += 1;
        importedProducts.push({
          id: created.id,
          _id: created._id,
          name: created.name,
          sku: created.sku,
          category: created.category,
          price: created.price,
          stock: created.stock,
          status: created.status,
          variantsCount: Array.isArray(created.variants) ? created.variants.length : 0,
          images: created.images || [],
        });
      } catch (err) {
        const isDupErr =
          err?.code === 'PRODUCT_EXISTS' ||
          err?.statusCode === 409 ||
          err?.code === 'P2002';

        if (isDupErr) {
          duplicates += 1;
        } else {
          failed += 1;
        }

        errors.push({
          rowNumber: row.rowNumber,
          sku: row.preview.sku,
          name: row.preview.name,
          status: isDupErr ? 'duplicate' : 'failed',
          reason: err?.message || 'Failed to import product row.',
        });
      }
    }
  }

  await recordAuditLog({
    actorUserId: actorUser?.id || null,
    action: 'PRODUCTS_BULK_IMPORTED',
    entityType: 'Product',
    summary: `Bulk product import (${sourceFileName || 'UI preview'}): ${imported} imported, ${failed} failed, ${skipped} skipped, ${duplicates} duplicates out of ${evaluation.totalRows}`,
    metadata: {
      sourceFileName,
      total: evaluation.totalRows,
      imported,
      failed,
      skipped,
      duplicates,
    },
  });

  const errorReportCsv =
    errors.length > 0
      ? buildSafeCsv(
          ['Row Number', 'SKU', 'Product Name', 'Result Status', 'Error Reason'],
          errors.map((e) => [e.rowNumber, e.sku, e.name, e.status, e.reason])
        )
      : '';

  const result = {
    summary: {
      total: evaluation.totalRows,
      imported,
      failed,
      skipped,
      duplicates,
    },
    importedProducts,
    errors,
    errorReportCsv,
    storage: evaluation.storage,
    deduplicated: false,
  };

  if (cleanKey) {
    importIdempotencyCache.set(cleanKey, {
      createdAt: Date.now(),
      result,
    });
  }

  return result;
};
