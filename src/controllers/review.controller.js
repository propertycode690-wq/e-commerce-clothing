import * as reviewService from '../services/review.service.js';
import { ApiResponse } from '../utils/ApiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';

export const listProductReviews = asyncHandler(async (req, res) => {
  const reviews = await reviewService.listApprovedProductReviews(req.params.productId);
  return ApiResponse.send(res, 200, 'Product reviews retrieved', { reviews });
});

export const listAllReviews = asyncHandler(async (req, res) => {
  const reviews = await reviewService.listAllReviews(req.query);
  return ApiResponse.send(res, 200, 'Reviews retrieved successfully', { reviews });
});

export const submitReview = asyncHandler(async (req, res) => {
  const review = await reviewService.submitReview(req.user, req.body);
  return ApiResponse.send(res, 201, 'Review submitted for moderation', { review });
});

export const moderateReview = asyncHandler(async (req, res) => {
  const review = await reviewService.moderateReview(req.params.id, req.body.status);
  return ApiResponse.send(res, 200, `Review marked as ${req.body.status}`, { review });
});

export const deleteReview = asyncHandler(async (req, res) => {
  await reviewService.deleteReview(req.params.id, req.user);
  return ApiResponse.send(res, 200, 'Review deleted successfully', null);
});
