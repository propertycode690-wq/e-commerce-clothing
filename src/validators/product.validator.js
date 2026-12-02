import { z } from 'zod';
import { PRODUCT_STATUSES } from '../utils/constants.js';

const optionalNonNegNumber = z.preprocess(
  (v) => (v === '' || v === null || v === undefined ? null : v),
  z.coerce.number().nonnegative().nullable().optional()
);

const queryNonNegNumber = z.preprocess(
  (v) => (v === '' || v === null || v === undefined ? undefined : v),
  z.coerce.number().nonnegative().optional()
);

const optionalTrimmedString = (max) =>
  z.preprocess(
    (v) => {
      if (v === null || v === undefined) return undefined;
      const s = String(v).trim();
      return s === '' ? undefined : s;
    },
    z.string().max(max).optional()
  );

const nullableTrimmedString = (max) =>
  z.preprocess(
    (v) => {
      if (v === undefined) return undefined;
      if (v === null) return null;
      const s = String(v).trim();
      return s === '' ? null : s;
    },
    z.string().max(max).nullable().optional()
  );

const productVariantSchema = z.object({
  id: optionalTrimmedString(80),
  sku: z.string().trim().min(1).max(80),
  size: optionalTrimmedString(40),
  color: optionalTrimmedString(60),
  price: optionalNonNegNumber,
  stock: z.coerce.number().int().nonnegative().default(0),
});

export const listProductsQuerySchema = {
  query: z.object({
    page: z.coerce.number().int().positive().optional(),
    limit: z.coerce.number().int().positive().max(100).optional(),
    search: z.string().trim().optional(),
    category: z.string().trim().optional(),
    brand: z.string().trim().optional(),
    collection: z.string().trim().optional(),
    targetGender: z.string().trim().optional(),
    fabric: z.string().trim().optional(),
    fit: z.string().trim().optional(),
    size: z.string().trim().optional(),
    color: z.string().trim().optional(),
    offerCategory: z.string().trim().optional(),
    featured: z.union([z.boolean(), z.enum(['true', 'false'])]).optional(),
    onSale: z.union([z.boolean(), z.enum(['true', 'false'])]).optional(),
    flashSale: z.union([z.boolean(), z.enum(['true', 'false'])]).optional(),
    availability: z
      .enum(['in_stock', 'low_stock', 'out_of_stock', 'all', 'inStock', 'lowStock', 'outOfStock'])
      .optional(),
    status: z.enum([...PRODUCT_STATUSES, 'All']).optional(),
    sort: z
      .enum([
        'newest',
        'price_asc',
        'price_desc',
        'rating',
        'popular',
        'popularity',
        'featured',
        'discount',
        'salesCount',
        'price',
        'stock',
      ])
      .optional(),
    minPrice: queryNonNegNumber,
    maxPrice: queryNonNegNumber,
  }),
};

const imageEntrySchema = z.union([
  z.string().trim().min(1),
  z.object({
    url: z.string().trim().min(1),
    colorTag: z.string().trim().max(60).nullable().optional(),
    publicId: z.string().trim().max(255).nullable().optional(),
    storageProvider: z.string().trim().max(30).nullable().optional(),
  }),
]);

export const createProductSchema = {
  body: z.object({
    name: z.string().trim().min(2).max(200),
    slug: optionalTrimmedString(220),
    description: nullableTrimmedString(5000),
    sku: z.string().trim().min(1).max(80),
    price: z.coerce.number().nonnegative(),
    compareAtPrice: optionalNonNegNumber,
    costPrice: optionalNonNegNumber,
    taxPercent: z.coerce.number().min(0).max(100).optional(),
    categoryId: optionalTrimmedString(80),
    category: optionalTrimmedString(120),
    brandId: nullableTrimmedString(80),
    brand: nullableTrimmedString(120),
    collectionIds: z.array(z.string().trim().min(1)).optional(),
    targetGender: z
      .preprocess(
        (v) => (v === '' ? null : v),
        z.enum(['women', 'men', 'girls', 'boys', 'kids_boy', 'kids_girl', 'unisex']).nullable().optional()
      ),
    fabric: nullableTrimmedString(80),
    fit: nullableTrimmedString(80),
    badge: nullableTrimmedString(60),
    tags: z.array(z.string().trim()).optional(),
    status: z.enum(PRODUCT_STATUSES).default('Published'),
    featured: z.boolean().optional(),
    flashSale: z.boolean().optional(),
    onSale: z.boolean().optional(),
    offerCategory: nullableTrimmedString(80),
    weight: nullableTrimmedString(40),
    dimensions: nullableTrimmedString(60),
    deliveryDays: nullableTrimmedString(40),
    freeShipping: z.boolean().optional(),
    lowStockThreshold: z.coerce.number().int().nonnegative().optional(),
    stock: z.coerce.number().int().nonnegative().default(0),
    images: z.array(imageEntrySchema).optional(),
    variants: z.array(productVariantSchema).optional(),
  }),
};

export const updateProductSchema = {
  params: z.object({
    id: z.string().trim().min(1),
  }),
  body: createProductSchema.body.partial(),
};

export const bulkTemplateQuerySchema = {
  query: z.object({
    format: z.enum(['xlsx', 'csv']).default('xlsx'),
  }),
};

const parseJsonObjectIfString = (val) => {
  if (val === undefined || val === null || val === '') return undefined;
  if (typeof val === 'string') {
    try {
      return JSON.parse(val);
    } catch {
      return val;
    }
  }
  return val;
};

export const bulkPreviewRowsSchema = {
  body: z.object({
    rows: z.array(z.any()).min(1).max(500),
    categoryOverrides: z.record(z.string(), z.string()).optional(),
    rowImageOverrides: z.record(z.string(), z.array(imageEntrySchema)).optional(),
    uploadedMediaMap: z.record(z.string(), z.any()).optional(),
  }),
};

export const bulkImportSchema = {
  body: z.object({
    rows: z.preprocess(parseJsonObjectIfString, z.array(z.any()).max(500).optional()),
    categoryOverrides: z.preprocess(
      parseJsonObjectIfString,
      z.record(z.string(), z.string()).optional()
    ),
    rowImageOverrides: z.preprocess(
      parseJsonObjectIfString,
      z.record(z.string(), z.array(imageEntrySchema)).optional()
    ),
    uploadedMediaMap: z.preprocess(
      parseJsonObjectIfString,
      z.record(z.string(), z.any()).optional()
    ),
    idempotencyKey: optionalTrimmedString(120),
    batchSize: z.coerce.number().int().min(1).max(50).optional(),
  }),
};
