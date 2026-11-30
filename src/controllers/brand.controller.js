import * as brandService from '../services/brand.service.js';
import { ApiResponse } from '../utils/ApiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';

export const listBrands = asyncHandler(async (_req, res) => {
  const brands = await brandService.listBrands();
  return ApiResponse.send(res, 200, 'Brands retrieved successfully', { brands });
});

export const getBrandByIdOrSlug = asyncHandler(async (req, res) => {
  const brand = await brandService.getBrandByIdOrSlug(req.params.idOrSlug);
  return ApiResponse.send(res, 200, 'Brand retrieved successfully', { brand });
});

export const createBrand = asyncHandler(async (req, res) => {
  const brand = await brandService.createBrand(req.body, req.user);
  return ApiResponse.send(res, 201, 'Brand created successfully', { brand });
});

export const updateBrand = asyncHandler(async (req, res) => {
  const brand = await brandService.updateBrand(req.params.id, req.body, req.user);
  return ApiResponse.send(res, 200, 'Brand updated successfully', { brand });
});

export const deleteBrand = asyncHandler(async (req, res) => {
  await brandService.deleteBrand(req.params.id, req.user);
  return ApiResponse.send(res, 200, 'Brand deleted successfully', null);
});
