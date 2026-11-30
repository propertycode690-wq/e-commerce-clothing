import * as collectionService from '../services/collection.service.js';
import { ApiResponse } from '../utils/ApiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';

export const listCollections = asyncHandler(async (req, res) => {
  const collections = await collectionService.listCollections(req.query);
  return ApiResponse.send(res, 200, 'Collections retrieved successfully', { collections });
});

export const getCollectionByIdOrSlug = asyncHandler(async (req, res) => {
  const collection = await collectionService.getCollectionByIdOrSlug(req.params.idOrSlug);
  return ApiResponse.send(res, 200, 'Collection retrieved successfully', { collection });
});

export const createCollection = asyncHandler(async (req, res) => {
  const collection = await collectionService.createCollection(req.body, req.user);
  return ApiResponse.send(res, 201, 'Collection created successfully', { collection });
});

export const updateCollection = asyncHandler(async (req, res) => {
  const collection = await collectionService.updateCollection(req.params.id, req.body, req.user);
  return ApiResponse.send(res, 200, 'Collection updated successfully', { collection });
});

export const deleteCollection = asyncHandler(async (req, res) => {
  await collectionService.deleteCollection(req.params.id, req.user);
  return ApiResponse.send(res, 200, 'Collection deleted successfully', null);
});

export const addProducts = asyncHandler(async (req, res) => {
  const collection = await collectionService.addProductsToCollection(
    req.params.id,
    req.body.productIds || []
  );
  return ApiResponse.send(res, 200, 'Products added to collection', { collection });
});

export const removeProduct = asyncHandler(async (req, res) => {
  const collection = await collectionService.removeProductFromCollection(
    req.params.id,
    req.params.productId
  );
  return ApiResponse.send(res, 200, 'Product removed from collection', { collection });
});

export const reorderProducts = asyncHandler(async (req, res) => {
  const collection = await collectionService.reorderCollectionProducts(
    req.params.id,
    req.body.productIds || []
  );
  return ApiResponse.send(res, 200, 'Collection products reordered', { collection });
});
