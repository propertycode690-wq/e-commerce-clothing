import * as bulkProductService from '../services/bulkProduct.service.js';
import * as productService from '../services/product.service.js';
import { ApiResponse } from '../utils/ApiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { generateBulkTemplateFile } from '../utils/bulkSpreadsheet.js';

export const listProducts = asyncHandler(async (req, res) => {
  const result = await productService.listProducts(req.query, req.user);
  return ApiResponse.send(
    res,
    200,
    'Products retrieved successfully',
    { products: result.products, stats: result.stats },
    result.meta
  );
});

export const getFeaturedProducts = asyncHandler(async (_req, res) => {
  const products = await productService.getFeaturedProducts();
  return ApiResponse.send(res, 200, 'Featured products retrieved successfully', { products });
});

export const getOfferCategories = asyncHandler(async (_req, res) => {
  const offers = await productService.getOfferCategories();
  return ApiResponse.send(res, 200, 'Offer categories retrieved successfully', { offers });
});

export const getProductByIdOrSlug = asyncHandler(async (req, res) => {
  const product = await productService.getProductByIdOrSlug(req.params.idOrSlug, req.user);
  return ApiResponse.send(res, 200, 'Product retrieved successfully', { product });
});

export const createProduct = asyncHandler(async (req, res) => {
  const product = await productService.createProduct(req.body, req.user);
  return ApiResponse.send(res, 201, 'Product created successfully', { product });
});

export const updateProduct = asyncHandler(async (req, res) => {
  const product = await productService.updateProduct(req.params.id, req.body, req.user);
  return ApiResponse.send(res, 200, 'Product updated successfully', { product });
});

export const deleteProduct = asyncHandler(async (req, res) => {
  const result = await productService.deleteOrArchiveProduct(req.params.id, req.user);
  const message = result.archived
    ? 'Product archived (preserved for existing orders)'
    : 'Product deleted successfully';
  return ApiResponse.send(res, 200, message, result);
});

export const getBulkMeta = asyncHandler(async (_req, res) => {
  const meta = await bulkProductService.getBulkUploadMetadata();
  return ApiResponse.send(res, 200, 'Bulk upload metadata retrieved successfully', meta);
});

export const downloadBulkTemplate = asyncHandler(async (req, res) => {
  const meta = await bulkProductService.getBulkUploadMetadata();
  const format = req.query.format || 'xlsx';
  const file = await generateBulkTemplateFile({
    format,
    categories: meta.categories,
    brands: meta.brands,
  });

  res.setHeader('Content-Type', file.contentType);
  res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  return res.status(200).send(file.buffer);
});

export const previewBulkFile = asyncHandler(async (req, res) => {
  const parseJsonObj = (raw) => {
    if (!raw) return {};
    if (typeof raw === 'object') return raw;
    try {
      return JSON.parse(raw);
    } catch {
      return {};
    }
  };

  const result = await bulkProductService.previewBulkProductsFromFile({
    file: req.file,
    categoryOverrides: parseJsonObj(req.body?.categoryOverrides),
    rowImageOverrides: parseJsonObj(req.body?.rowImageOverrides),
    uploadedMediaMap: parseJsonObj(req.body?.uploadedMediaMap),
  });

  return ApiResponse.send(res, 200, 'Bulk file parsed and validated successfully', result);
});

export const previewBulkRows = asyncHandler(async (req, res) => {
  const result = await bulkProductService.evaluateBulkRows({
    parsedRows: req.body.rows,
    categoryOverrides: req.body.categoryOverrides || {},
    rowImageOverrides: req.body.rowImageOverrides || {},
    uploadedMediaMap: req.body.uploadedMediaMap || {},
  });

  return ApiResponse.send(res, 200, 'Bulk rows validated successfully', result);
});

export const importBulkProducts = asyncHandler(async (req, res) => {
  const result = await bulkProductService.importBulkProducts(
    {
      file: req.file || null,
      rows: req.body.rows || null,
      categoryOverrides: req.body.categoryOverrides || {},
      rowImageOverrides: req.body.rowImageOverrides || {},
      uploadedMediaMap: req.body.uploadedMediaMap || {},
      idempotencyKey: req.body.idempotencyKey || req.headers['x-idempotency-key'] || null,
      batchSize: req.body.batchSize,
    },
    req.user
  );

  return ApiResponse.send(res, 200, 'Bulk product import processed', result);
});
