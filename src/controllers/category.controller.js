import * as categoryService from '../services/category.service.js';
import { ApiResponse } from '../utils/ApiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';

export const listCategories = asyncHandler(async (req, res) => {
  const categories = await categoryService.listCategories(req.query);
  return ApiResponse.send(res, 200, 'Categories retrieved successfully', { categories });
});

export const getCategoryByIdOrSlug = asyncHandler(async (req, res) => {
  const category = await categoryService.getCategoryByIdOrSlug(req.params.idOrSlug);
  return ApiResponse.send(res, 200, 'Category retrieved successfully', { category });
});

export const createCategory = asyncHandler(async (req, res) => {
  const category = await categoryService.createCategory(req.body, req.user);
  return ApiResponse.send(res, 201, 'Category created successfully', { category });
});

export const updateCategory = asyncHandler(async (req, res) => {
  const category = await categoryService.updateCategory(req.params.id, req.body, req.user);
  return ApiResponse.send(res, 200, 'Category updated successfully', { category });
});

export const deleteCategory = asyncHandler(async (req, res) => {
  await categoryService.deleteCategory(req.params.id, req.user);
  return ApiResponse.send(res, 200, 'Category deleted successfully', null);
});
