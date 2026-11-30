import * as marketingService from '../services/marketing.service.js';
import { ApiResponse } from '../utils/ApiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';

export const validateCoupon = asyncHandler(async (req, res) => {
  const result = await marketingService.validateCoupon(req.body, req.user);
  return ApiResponse.send(res, 200, 'Coupon is valid', result);
});

export const listCoupons = asyncHandler(async (_req, res) => {
  const coupons = await marketingService.listCoupons();
  return ApiResponse.send(res, 200, 'Coupons retrieved successfully', { coupons });
});

export const createCoupon = asyncHandler(async (req, res) => {
  const coupon = await marketingService.createCoupon(req.body, req.user);
  return ApiResponse.send(res, 201, 'Coupon created successfully', { coupon });
});

export const updateCoupon = asyncHandler(async (req, res) => {
  const coupon = await marketingService.updateCoupon(req.params.id, req.body, req.user);
  return ApiResponse.send(res, 200, 'Coupon updated successfully', { coupon });
});

export const deleteCoupon = asyncHandler(async (req, res) => {
  await marketingService.deleteCoupon(req.params.id, req.user);
  return ApiResponse.send(res, 200, 'Coupon deleted successfully', null);
});
