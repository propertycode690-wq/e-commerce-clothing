import { prisma } from '../config/database.js';
import { ApiError } from '../utils/ApiError.js';
import { INTERNAL_ROLES } from '../utils/constants.js';
import { roundCurrency } from '../utils/formatters.js';

const formatReview = (r) => ({
  id: r.id,
  _id: r.id,
  productId: r.productId,
  productName: r.product?.name || '',
  userId: r.userId,
  customerName: r.customerName,
  rating: r.rating,
  title: r.title || '',
  comment: r.comment,
  verifiedPurchase: r.verifiedPurchase,
  status: r.status,
  createdAt: r.createdAt,
});

const syncProductRatingAggregates = async (productId, txClient = prisma) => {
  const agg = await txClient.review.aggregate({
    where: { productId, status: 'Approved' },
    _avg: { rating: true },
    _count: { id: true },
  });

  const ratingAvg = agg._avg.rating ? roundCurrency(agg._avg.rating) : 0;
  const reviewsCount = agg._count.id || 0;

  await txClient.product.update({
    where: { id: productId },
    data: { ratingAvg, reviewsCount },
  });
};

export const listApprovedProductReviews = async (productId) => {
  const reviews = await prisma.review.findMany({
    where: { productId, status: 'Approved' },
    orderBy: { createdAt: 'desc' },
  });
  return reviews.map(formatReview);
};

export const listAllReviews = async (query = {}) => {
  const where = {};
  if (query.status && query.status !== 'All') {
    where.status = query.status;
  }

  const reviews = await prisma.review.findMany({
    where,
    include: { product: { select: { id: true, name: true } } },
    orderBy: { createdAt: 'desc' },
  });
  return reviews.map(formatReview);
};

export const submitReview = async (user, { productId, rating, title, comment }) => {
  const product = await prisma.product.findFirst({
    where: { id: productId, status: 'Published' },
    select: { id: true },
  });
  if (!product) {
    throw new ApiError(404, 'Product not found', { code: 'PRODUCT_NOT_FOUND' });
  }

  const duplicate = await prisma.review.findUnique({
    where: { productId_userId: { productId, userId: user.id } },
  });
  if (duplicate) {
    throw new ApiError(409, 'You have already submitted a review for this product', {
      code: 'DUPLICATE_REVIEW',
    });
  }

  const purchased = await prisma.orderItem.findFirst({
    where: {
      productId,
      order: {
        userId: user.id,
        orderStatus: { not: 'Cancelled' },
      },
    },
    select: { id: true },
  });

  const created = await prisma.review.create({
    data: {
      productId,
      userId: user.id,
      customerName: user.name,
      rating: Number(rating),
      title: title ? String(title).trim().slice(0, 200) : null,
      comment: String(comment).trim(),
      verifiedPurchase: Boolean(purchased),
      status: 'Pending',
    },
  });

  return formatReview(created);
};

export const moderateReview = async (reviewId, status) => {
  const existing = await prisma.review.findUnique({ where: { id: reviewId } });
  if (!existing) {
    throw new ApiError(404, 'Review not found', { code: 'REVIEW_NOT_FOUND' });
  }

  const updated = await prisma.$transaction(async (tx) => {
    const rev = await tx.review.update({
      where: { id: reviewId },
      data: { status },
      include: { product: { select: { id: true, name: true } } },
    });
    await syncProductRatingAggregates(existing.productId, tx);
    return rev;
  });

  return formatReview(updated);
};

export const deleteReview = async (reviewId, actorUser) => {
  const existing = await prisma.review.findUnique({ where: { id: reviewId } });
  if (!existing) {
    throw new ApiError(404, 'Review not found', { code: 'REVIEW_NOT_FOUND' });
  }

  if (!INTERNAL_ROLES.includes(actorUser.role) && existing.userId !== actorUser.id) {
    throw new ApiError(403, 'You do not have permission to delete this review', {
      code: 'FORBIDDEN',
    });
  }

  await prisma.$transaction(async (tx) => {
    await tx.review.delete({ where: { id: reviewId } });
    await syncProductRatingAggregates(existing.productId, tx);
  });
};
