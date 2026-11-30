import * as inventoryService from '../services/inventory.service.js';
import { ApiResponse } from '../utils/ApiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';

export const getOverview = asyncHandler(async (req, res) => {
  const result = await inventoryService.getInventoryOverview(req.query);
  return ApiResponse.send(res, 200, 'Inventory overview retrieved', result);
});

export const listMovements = asyncHandler(async (req, res) => {
  const query = {
    ...req.query,
    ...(req.params.id ? { productId: req.params.id } : {}),
  };
  const result = await inventoryService.listInventoryMovements(query);
  return ApiResponse.send(
    res,
    200,
    'Inventory movements retrieved',
    { movements: result.movements },
    result.meta
  );
});

export const adjustStock = asyncHandler(async (req, res) => {
  const productId = req.params.id || req.body.productId;
  const result = await inventoryService.applyStockAdjustment(
    { ...req.body, productId },
    req.user
  );
  return ApiResponse.send(res, 200, 'Inventory adjusted successfully', result);
});
