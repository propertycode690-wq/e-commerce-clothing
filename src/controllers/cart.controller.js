import * as cartService from '../services/cart.service.js';
import { env } from '../config/env.js';
import { ApiResponse } from '../utils/ApiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const getGuestSessionId = (req) =>
  req.cookies?.[cartService.GUEST_CART_COOKIE_NAME] ||
  req.get('x-guest-session') ||
  null;

const ensureGuestCookieIfNeeded = (req, res) => {
  if (req.user?.id) return null;
  let guestId = getGuestSessionId(req);
  if (!guestId) {
    guestId = cartService.generateGuestSessionId();
    res.cookie(cartService.GUEST_CART_COOKIE_NAME, guestId, {
      httpOnly: true,
      secure: env.NODE_ENV === 'production',
      sameSite: env.NODE_ENV === 'production' ? 'none' : 'lax',
      maxAge: 30 * 24 * 60 * 60 * 1000,
    });
  }
  return guestId;
};

export const getCart = asyncHandler(async (req, res) => {
  const cart = await cartService.getCart({
    userId: req.user?.id,
    guestSessionId: getGuestSessionId(req),
  });
  return ApiResponse.send(res, 200, 'Cart retrieved successfully', { cart });
});

export const addItem = asyncHandler(async (req, res) => {
  const guestSessionId = ensureGuestCookieIfNeeded(req, res);
  const cart = await cartService.addItemToCart(
    { userId: req.user?.id, guestSessionId },
    req.body
  );
  return ApiResponse.send(res, 200, 'Item added to cart', { cart, guestSessionId });
});

export const updateItemQuantity = asyncHandler(async (req, res) => {
  const cart = await cartService.updateCartItemQuantity(
    { userId: req.user?.id, guestSessionId: getGuestSessionId(req) },
    req.params.itemId,
    req.body.quantity
  );
  return ApiResponse.send(res, 200, 'Cart item updated', { cart });
});

export const removeItem = asyncHandler(async (req, res) => {
  const cart = await cartService.removeCartItem(
    { userId: req.user?.id, guestSessionId: getGuestSessionId(req) },
    req.params.itemId
  );
  return ApiResponse.send(res, 200, 'Item removed from cart', { cart });
});

export const clearCart = asyncHandler(async (req, res) => {
  const cart = await cartService.clearCart({
    userId: req.user?.id,
    guestSessionId: getGuestSessionId(req),
  });
  return ApiResponse.send(res, 200, 'Cart cleared', { cart });
});

export const applyCoupon = asyncHandler(async (req, res) => {
  const cart = await cartService.applyCouponToCart(
    { userId: req.user?.id, guestSessionId: getGuestSessionId(req) },
    req.body.code
  );
  return ApiResponse.send(
    res,
    200,
    req.body.code ? 'Coupon applied to cart' : 'Coupon removed from cart',
    { cart }
  );
});

export const mergeGuestCart = asyncHandler(async (req, res) => {
  const guestId = req.body.guestSessionId || getGuestSessionId(req);
  const cart = await cartService.mergeGuestCartIntoUser(req.user.id, guestId);
  res.clearCookie(cartService.GUEST_CART_COOKIE_NAME);
  return ApiResponse.send(res, 200, 'Guest cart merged successfully', { cart });
});
