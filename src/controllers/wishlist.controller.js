import * as wishlistService from '../services/wishlist.service.js';
import { ApiResponse } from '../utils/ApiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';

export const getWishlist = asyncHandler(async (req, res) => {
  const wishlist = await wishlistService.getWishlist(req.user.id);
  return ApiResponse.send(res, 200, 'Wishlist retrieved successfully', { wishlist });
});

export const addItem = asyncHandler(async (req, res) => {
  const wishlist = await wishlistService.addToWishlist(req.user.id, req.body.productId);
  return ApiResponse.send(res, 201, 'Added to wishlist', { wishlist });
});

export const removeItem = asyncHandler(async (req, res) => {
  const wishlist = await wishlistService.removeFromWishlist(req.user.id, req.params.productId);
  return ApiResponse.send(res, 200, 'Removed from wishlist', { wishlist });
});
