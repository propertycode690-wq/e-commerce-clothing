import * as analyticsService from '../services/analytics.service.js';
import { ApiResponse } from '../utils/ApiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';

export const getDashboard = asyncHandler(async (_req, res) => {
  const data = await analyticsService.getDashboardAnalytics();
  return ApiResponse.send(res, 200, 'Dashboard analytics retrieved', data);
});

export const getSales = asyncHandler(async (req, res) => {
  const data = await analyticsService.getSalesAnalytics(req.query);
  return ApiResponse.send(res, 200, 'Sales analytics retrieved', data);
});

export const getProducts = asyncHandler(async (_req, res) => {
  const data = await analyticsService.getProductAnalytics();
  return ApiResponse.send(res, 200, 'Product analytics retrieved', data);
});

export const getCustomers = asyncHandler(async (req, res) => {
  const data = await analyticsService.getCustomerAnalytics(req.query);
  return ApiResponse.send(res, 200, 'Customer analytics retrieved', data);
});
