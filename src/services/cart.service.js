import crypto from 'node:crypto';
import { prisma } from '../config/database.js';
import { ApiError } from '../utils/ApiError.js';
import { roundCurrency } from '../utils/formatters.js';

export const GUEST_CART_COOKIE_NAME = 'laprimora_guest_cart';

export const generateGuestSessionId = () => crypto.randomBytes(24).toString('hex');

const CART_INCLUDE = {
  items: {
    orderBy: { createdAt: 'asc' },
    include: {
      product: {
        include: {
          images: { orderBy: { sortOrder: 'asc' }, take: 1 },
        },
      },
      variant: true,
    },
  },
};

const getShippingThreshold = async () => {
  const settings = await prisma.shippingSettings.findFirst();
  return {
    freeShippingThreshold: settings ? Number(settings.freeShippingThreshold) : 999,
    standardRate: settings ? Number(settings.standardRate) : 50,
  };
};

export const calculateCouponDiscount = async (
  couponCode,
  subtotal,
  userId = null,
  txClient = prisma
) => {
  if (!couponCode) return { coupon: null, discountAmount: 0, freeShipping: false };

  const code = String(couponCode).trim().toUpperCase();
  const coupon = await txClient.coupon.findUnique({ where: { code } });
  if (!coupon || coupon.status !== 'Active') {
    return { coupon: null, discountAmount: 0, freeShipping: false, invalidReason: 'Coupon is invalid or inactive' };
  }

  const now = new Date();
  if (coupon.startsAt && coupon.startsAt > now) {
    return { coupon: null, discountAmount: 0, freeShipping: false, invalidReason: 'Coupon is not active yet' };
  }
  if (coupon.expiryDate && coupon.expiryDate < now) {
    return { coupon: null, discountAmount: 0, freeShipping: false, invalidReason: 'Coupon has expired' };
  }
  if (coupon.usageLimit !== null && coupon.usedCount >= coupon.usageLimit) {
    return { coupon: null, discountAmount: 0, freeShipping: false, invalidReason: 'Coupon usage limit reached' };
  }
  if (subtotal < Number(coupon.minOrderAmount)) {
    return {
      coupon: null,
      discountAmount: 0,
      freeShipping: false,
      invalidReason: `Minimum order amount of ₹${Number(coupon.minOrderAmount)} required`,
    };
  }

  if (userId && coupon.perUserLimit) {
    const userRedemptions = await txClient.couponRedemption.count({
      where: { couponId: coupon.id, userId },
    });
    if (userRedemptions >= coupon.perUserLimit) {
      return { coupon: null, discountAmount: 0, freeShipping: false, invalidReason: 'Per-user redemption limit reached' };
    }
  }

  let discountAmount = 0;
  let freeShipping = false;
  const val = Number(coupon.discountValue);

  if (coupon.discountType === 'percentage') {
    discountAmount = roundCurrency((subtotal * val) / 100);
    if (coupon.maxDiscount !== null) {
      discountAmount = Math.min(discountAmount, Number(coupon.maxDiscount));
    }
  } else if (coupon.discountType === 'flat') {
    discountAmount = Math.min(subtotal, roundCurrency(val));
  } else if (coupon.discountType === 'free_shipping') {
    freeShipping = true;
  }

  return {
    coupon: {
      id: coupon.id,
      code: coupon.code,
      discountType: coupon.discountType,
      discountValue: val,
      isFreeDelivery: freeShipping,
    },
    discountAmount,
    freeShipping,
  };
};

const formatCartResponse = async (cart) => {
  if (!cart) {
    return {
      id: null,
      items: [],
      itemCount: 0,
      subtotal: 0,
      totalMrp: 0,
      productDiscount: 0,
      discountAmount: 0,
      taxAmount: 0,
      deliveryFee: 0,
      finalTotal: 0,
      appliedCoupon: null,
    };
  }

  let subtotal = 0;
  let totalMrp = 0;
  let taxAmount = 0;
  let itemCount = 0;

  const formattedItems = cart.items.map((item) => {
    const unitPrice =
      item.variant?.priceOverride !== null && item.variant?.priceOverride !== undefined
        ? Number(item.variant.priceOverride)
        : Number(item.product.price);
    const compareAt =
      item.product.compareAtPrice !== null && item.product.compareAtPrice !== undefined
        ? Number(item.product.compareAtPrice)
        : unitPrice;
    const taxPercent = Number(item.product.taxPercent ?? 5);
    const lineTotal = roundCurrency(unitPrice * item.quantity);
    const lineTax = roundCurrency((lineTotal * taxPercent) / 100);

    subtotal = roundCurrency(subtotal + lineTotal);
    totalMrp = roundCurrency(totalMrp + compareAt * item.quantity);
    taxAmount = roundCurrency(taxAmount + lineTax);
    itemCount += item.quantity;

    const availableStock = item.variant ? item.variant.stock : item.product.stock;

    return {
      id: item.id,
      productId: item.productId,
      variantId: item.variantId,
      name: item.product.name,
      slug: item.product.slug,
      sku: item.variant?.sku || item.product.sku,
      image: item.product.images?.[0]?.url || null,
      size: item.size,
      color: item.color,
      quantity: item.quantity,
      unitPrice,
      price: unitPrice,
      originalPrice: compareAt,
      taxPercent,
      lineTax,
      lineTotal,
      availableStock,
      inStock: item.product.status === 'Published' && availableStock >= item.quantity,
    };
  });

  const { freeShippingThreshold, standardRate } = await getShippingThreshold();
  const couponResult = cart.appliedCouponCode
    ? await calculateCouponDiscount(cart.appliedCouponCode, subtotal, cart.userId)
    : { coupon: null, discountAmount: 0, freeShipping: false };

  const deliveryFee =
    subtotal === 0 || subtotal >= freeShippingThreshold || couponResult.freeShipping
      ? 0
      : standardRate;

  const discountAmount = couponResult.discountAmount || 0;
  const finalTotal = Math.max(0, roundCurrency(subtotal - discountAmount + deliveryFee + taxAmount));

  return {
    id: cart.id,
    items: formattedItems,
    itemCount,
    subtotal,
    totalMrp,
    productDiscount: Math.max(0, roundCurrency(totalMrp - subtotal)),
    discountAmount,
    taxAmount,
    deliveryFee,
    finalTotal,
    appliedCoupon: couponResult.coupon,
  };
};

const getOrCreateCart = async ({ userId, guestSessionId }) => {
  if (userId) {
    let cart = await prisma.cart.findUnique({
      where: { userId },
      include: CART_INCLUDE,
    });
    if (!cart) {
      cart = await prisma.cart.create({
        data: { userId },
        include: CART_INCLUDE,
      });
    }
    return cart;
  }

  if (guestSessionId) {
    let cart = await prisma.cart.findUnique({
      where: { guestSessionId },
      include: CART_INCLUDE,
    });
    if (!cart) {
      cart = await prisma.cart.create({
        data: { guestSessionId },
        include: CART_INCLUDE,
      });
    }
    return cart;
  }

  return null;
};

export const getCart = async ({ userId, guestSessionId }) => {
  if (!userId && !guestSessionId) {
    return formatCartResponse(null);
  }

  const cart = await prisma.cart.findUnique({
    where: userId ? { userId } : { guestSessionId },
    include: CART_INCLUDE,
  });

  return formatCartResponse(cart);
};

export const addItemToCart = async ({ userId, guestSessionId }, input) => {
  const cart = await getOrCreateCart({ userId, guestSessionId });
  if (!cart) {
    throw new ApiError(400, 'Cart session is required', { code: 'CART_SESSION_REQUIRED' });
  }

  const product = await prisma.product.findFirst({
    where: { id: input.productId, status: 'Published' },
    include: { variants: true },
  });
  if (!product) {
    throw new ApiError(404, 'Product not found or unavailable', {
      code: 'PRODUCT_NOT_FOUND',
    });
  }

  const size = input.size || product.variants[0]?.size || 'Free Size';
  const color = input.color || product.variants[0]?.color || 'Default';

  let variant = null;
  if (input.variantId) {
    variant = product.variants.find((v) => v.id === input.variantId);
    if (!variant) {
      throw new ApiError(404, 'Selected variant not found', { code: 'VARIANT_NOT_FOUND' });
    }
  } else if (product.variants.length > 0) {
    variant =
      product.variants.find((v) => v.size === size && v.color === color) ||
      product.variants.find((v) => v.size === size) ||
      product.variants[0];
  }

  const availableStock = variant ? variant.stock : product.stock;
  const qty = Number(input.quantity) || 1;
  if (qty <= 0 || !Number.isInteger(qty)) {
    throw new ApiError(422, 'Quantity must be a positive integer', { code: 'VALIDATION_ERROR' });
  }

  const effectiveSize = variant ? variant.size : size;
  const effectiveColor = variant ? variant.color : color;

  const existingItem = await prisma.cartItem.findUnique({
    where: {
      cartId_productId_size_color: {
        cartId: cart.id,
        productId: product.id,
        size: effectiveSize,
        color: effectiveColor,
      },
    },
  });

  const nextQty = (existingItem?.quantity || 0) + qty;
  if (availableStock < nextQty) {
    throw new ApiError(
      409,
      `Only ${availableStock} unit(s) available for ${product.name} (${effectiveSize})`,
      { code: 'INSUFFICIENT_STOCK' }
    );
  }

  if (existingItem) {
    await prisma.cartItem.update({
      where: { id: existingItem.id },
      data: { quantity: nextQty, variantId: variant?.id || existingItem.variantId },
    });
  } else {
    await prisma.cartItem.create({
      data: {
        cartId: cart.id,
        productId: product.id,
        variantId: variant?.id || null,
        size: effectiveSize,
        color: effectiveColor,
        quantity: qty,
      },
    });
  }

  return getCart({ userId, guestSessionId });
};

export const updateCartItemQuantity = async ({ userId, guestSessionId }, itemId, quantity) => {
  const cart = await prisma.cart.findUnique({
    where: userId ? { userId } : { guestSessionId },
    select: { id: true },
  });
  if (!cart) {
    throw new ApiError(404, 'Cart not found', { code: 'CART_NOT_FOUND' });
  }

  const item = await prisma.cartItem.findFirst({
    where: { id: itemId, cartId: cart.id },
    include: { product: true, variant: true },
  });
  if (!item) {
    throw new ApiError(404, 'Cart item not found', { code: 'CART_ITEM_NOT_FOUND' });
  }

  const nextQty = Number(quantity);
  if (!Number.isInteger(nextQty) || nextQty < 0) {
    throw new ApiError(422, 'Quantity must be a non-negative integer', {
      code: 'VALIDATION_ERROR',
    });
  }

  if (nextQty === 0) {
    await prisma.cartItem.delete({ where: { id: item.id } });
    return getCart({ userId, guestSessionId });
  }

  const availableStock = item.variant ? item.variant.stock : item.product.stock;
  if (item.product.status !== 'Published' || availableStock < nextQty) {
    throw new ApiError(409, `Only ${availableStock} unit(s) available in stock`, {
      code: 'INSUFFICIENT_STOCK',
    });
  }

  await prisma.cartItem.update({
    where: { id: item.id },
    data: { quantity: nextQty },
  });

  return getCart({ userId, guestSessionId });
};

export const removeCartItem = async ({ userId, guestSessionId }, itemId) => {
  const cart = await prisma.cart.findUnique({
    where: userId ? { userId } : { guestSessionId },
    select: { id: true },
  });
  if (!cart) {
    throw new ApiError(404, 'Cart not found', { code: 'CART_NOT_FOUND' });
  }

  const existing = await prisma.cartItem.findFirst({
    where: { id: itemId, cartId: cart.id },
  });
  if (!existing) {
    throw new ApiError(404, 'Cart item not found', { code: 'CART_ITEM_NOT_FOUND' });
  }

  await prisma.cartItem.delete({ where: { id: existing.id } });
  return getCart({ userId, guestSessionId });
};

export const clearCart = async ({ userId, guestSessionId }) => {
  if (!userId && !guestSessionId) return formatCartResponse(null);

  const cart = await prisma.cart.findUnique({
    where: userId ? { userId } : { guestSessionId },
    select: { id: true },
  });
  if (!cart) return formatCartResponse(null);

  await prisma.$transaction([
    prisma.cartItem.deleteMany({ where: { cartId: cart.id } }),
    prisma.cart.update({ where: { id: cart.id }, data: { appliedCouponCode: null } }),
  ]);

  return getCart({ userId, guestSessionId });
};

export const applyCouponToCart = async ({ userId, guestSessionId }, couponCode) => {
  const cartState = await getCart({ userId, guestSessionId });
  if (!cartState.id) {
    throw new ApiError(404, 'Cart not found', { code: 'CART_NOT_FOUND' });
  }

  if (!couponCode) {
    await prisma.cart.update({
      where: { id: cartState.id },
      data: { appliedCouponCode: null },
    });
    return getCart({ userId, guestSessionId });
  }

  const check = await calculateCouponDiscount(couponCode, cartState.subtotal, userId);
  if (check.invalidReason || !check.coupon) {
    throw new ApiError(400, check.invalidReason || 'Invalid coupon code', {
      code: 'INVALID_COUPON',
    });
  }

  await prisma.cart.update({
    where: { id: cartState.id },
    data: { appliedCouponCode: check.coupon.code },
  });

  return getCart({ userId, guestSessionId });
};

export const mergeGuestCartIntoUser = async (userId, guestSessionId) => {
  if (!guestSessionId) {
    return getCart({ userId });
  }

  const guestCart = await prisma.cart.findUnique({
    where: { guestSessionId },
    include: CART_INCLUDE,
  });

  if (!guestCart || guestCart.items.length === 0) {
    if (guestCart) {
      await prisma.cart.delete({ where: { id: guestCart.id } });
    }
    return getCart({ userId });
  }

  const userCart = await getOrCreateCart({ userId });

  await prisma.$transaction(async (tx) => {
    for (const gItem of guestCart.items) {
      if (gItem.product.status !== 'Published') continue;
      const available = gItem.variant ? gItem.variant.stock : gItem.product.stock;
      if (available <= 0) continue;

      const existing = await tx.cartItem.findUnique({
        where: {
          cartId_productId_size_color: {
            cartId: userCart.id,
            productId: gItem.productId,
            size: gItem.size,
            color: gItem.color,
          },
        },
      });

      const mergedQty = Math.min(available, (existing?.quantity || 0) + gItem.quantity);
      if (existing) {
        await tx.cartItem.update({
          where: { id: existing.id },
          data: { quantity: mergedQty },
        });
      } else {
        await tx.cartItem.create({
          data: {
            cartId: userCart.id,
            productId: gItem.productId,
            variantId: gItem.variantId,
            size: gItem.size,
            color: gItem.color,
            quantity: mergedQty,
          },
        });
      }
    }

    if (guestCart.appliedCouponCode && !userCart.appliedCouponCode) {
      await tx.cart.update({
        where: { id: userCart.id },
        data: { appliedCouponCode: guestCart.appliedCouponCode },
      });
    }

    await tx.cart.delete({ where: { id: guestCart.id } });
  });

  return getCart({ userId });
};
