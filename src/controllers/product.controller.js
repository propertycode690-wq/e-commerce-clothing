import * as productService from '../services/product.service.js';
import { ApiResponse } from '../utils/ApiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';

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
