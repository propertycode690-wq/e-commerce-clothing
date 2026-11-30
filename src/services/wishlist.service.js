import { prisma } from '../config/database.js';
import { ApiError } from '../utils/ApiError.js';
import { formatProduct } from './product.service.js';

export const getWishlist = async (userId) => {
  let wishlist = await prisma.wishlist.findUnique({
    where: { userId },
    include: {
      items: {
        orderBy: { createdAt: 'desc' },
        include: {
          product: {
            include: {
              category: { select: { id: true, name: true, slug: true } },
              brand: { select: { id: true, name: true, slug: true } },
              images: { orderBy: { sortOrder: 'asc' } },
              variants: true,
            },
          },
        },
      },
    },
  });

  if (!wishlist) {
    wishlist = await prisma.wishlist.create({
      data: { userId },
      include: { items: [] },
    });
  }

  return {
    id: wishlist.id,
    items: (wishlist.items || []).map((item) => ({
      id: item.id,
      productId: item.productId,
      addedAt: item.createdAt,
      product: formatProduct(item.product),
    })),
    productIds: (wishlist.items || []).map((item) => item.productId),
  };
};

export const addToWishlist = async (userId, productId) => {
  const product = await prisma.product.findFirst({
    where: { id: productId, status: 'Published' },
    select: { id: true },
  });
  if (!product) {
    throw new ApiError(404, 'Product not found', { code: 'PRODUCT_NOT_FOUND' });
  }

  let wishlist = await prisma.wishlist.findUnique({ where: { userId } });
  if (!wishlist) {
    wishlist = await prisma.wishlist.create({ data: { userId } });
  }

  const existing = await prisma.wishlistItem.findUnique({
    where: {
      userId_productId: { userId, productId },
    },
  });

  if (existing) {
    throw new ApiError(409, 'Product is already in your wishlist', {
      code: 'WISHLIST_DUPLICATE',
    });
  }

  await prisma.wishlistItem.create({
    data: {
      wishlistId: wishlist.id,
      userId,
      productId,
    },
  });

  return getWishlist(userId);
};

export const removeFromWishlist = async (userId, productId) => {
  const deleted = await prisma.wishlistItem.deleteMany({
    where: { userId, productId },
  });

  if (deleted.count === 0) {
    throw new ApiError(404, 'Product not found in wishlist', {
      code: 'WISHLIST_ITEM_NOT_FOUND',
    });
  }

  return getWishlist(userId);
};
