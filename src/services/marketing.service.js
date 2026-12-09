import { prisma } from '../config/database.js';
import { ApiError } from '../utils/ApiError.js';
import { roundCurrency } from '../utils/formatters.js';
import { recordAuditLog } from './audit.service.js';
import { calculateCouponDiscount } from './cart.service.js';
import {
  enqueueMediaCleanupTasks,
  isLocalUploadPath,
  processMediaCleanupTasks,
} from './mediaLifecycle.service.js';
import { formatProduct } from './product.service.js';

// ============================================================================
// COUPONS
// ============================================================================

const formatCoupon = (c) => ({
  id: c.id,
  _id: c.id,
  code: c.code,
  discountType: c.discountType,
  discountValue: Number(c.discountValue),
  minOrderAmount: Number(c.minOrderAmount),
  maxDiscount: c.maxDiscount !== null ? Number(c.maxDiscount) : null,
  usageLimit: c.usageLimit,
  perUserLimit: c.perUserLimit,
  usedCount: c.usedCount,
  startsAt: c.startsAt,
  expiryDate: c.expiryDate,
  status: c.status,
  description: c.description || '',
  createdAt: c.createdAt,
});

export const validateCoupon = async ({ code, cartTotal }, user = null) => {
  const result = await calculateCouponDiscount(code, Number(cartTotal) || 0, user?.id || null);
  if (result.invalidReason || !result.coupon) {
    throw new ApiError(400, result.invalidReason || 'Invalid coupon code', {
      code: 'INVALID_COUPON',
    });
  }

  return {
    coupon: result.coupon,
    discountAmount: result.discountAmount,
    freeShipping: result.freeShipping,
  };
};

export const listCoupons = async () => {
  const coupons = await prisma.coupon.findMany({
    orderBy: { createdAt: 'desc' },
  });
  return coupons.map(formatCoupon);
};

export const createCoupon = async (input, actorUser) => {
  const code = input.code.trim().toUpperCase();
  const existing = await prisma.coupon.findUnique({ where: { code } });
  if (existing) {
    throw new ApiError(409, 'Coupon code already exists', { code: 'COUPON_EXISTS' });
  }

  const coupon = await prisma.coupon.create({
    data: {
      code,
      discountType: input.discountType === 'fixed' ? 'flat' : input.discountType,
      discountValue: Number(input.discountValue),
      minOrderAmount: Number(input.minOrderAmount) || 0,
      maxDiscount:
        input.maxDiscountAmount !== undefined || input.maxDiscount !== undefined
          ? Number(input.maxDiscountAmount ?? input.maxDiscount)
          : null,
      usageLimit: input.usageLimit !== undefined ? Number(input.usageLimit) : null,
      perUserLimit: input.perUserLimit !== undefined ? Number(input.perUserLimit) : 1,
      startsAt: input.startsAt ? new Date(input.startsAt) : null,
      expiryDate:
        input.expiresAt || input.expiryDate
          ? new Date(input.expiresAt || input.expiryDate)
          : null,
      status: input.isActive === false ? 'Inactive' : input.status || 'Active',
      description: input.description || null,
    },
  });

  await recordAuditLog({
    actorUserId: actorUser?.id || null,
    action: 'COUPON_CREATED',
    entityType: 'Coupon',
    entityId: coupon.id,
    summary: `Created coupon "${coupon.code}"`,
  });

  return formatCoupon(coupon);
};

export const updateCoupon = async (id, input, actorUser) => {
  const existing = await prisma.coupon.findUnique({ where: { id } });
  if (!existing) {
    throw new ApiError(404, 'Coupon not found', { code: 'COUPON_NOT_FOUND' });
  }

  const updated = await prisma.coupon.update({
    where: { id },
    data: {
      ...(input.discountType !== undefined
        ? { discountType: input.discountType === 'fixed' ? 'flat' : input.discountType }
        : {}),
      ...(input.discountValue !== undefined ? { discountValue: Number(input.discountValue) } : {}),
      ...(input.minOrderAmount !== undefined ? { minOrderAmount: Number(input.minOrderAmount) } : {}),
      ...(input.maxDiscount !== undefined ? { maxDiscount: Number(input.maxDiscount) } : {}),
      ...(input.usageLimit !== undefined ? { usageLimit: Number(input.usageLimit) } : {}),
      ...(input.expiryDate !== undefined ? { expiryDate: input.expiryDate ? new Date(input.expiryDate) : null } : {}),
      ...(input.status !== undefined ? { status: input.status } : {}),
      ...(input.description !== undefined ? { description: input.description } : {}),
    },
  });

  await recordAuditLog({
    actorUserId: actorUser?.id || null,
    action: 'COUPON_UPDATED',
    entityType: 'Coupon',
    entityId: id,
    summary: `Updated coupon "${updated.code}"`,
  });

  return formatCoupon(updated);
};

export const deleteCoupon = async (id, actorUser) => {
  const existing = await prisma.coupon.findUnique({
    where: { id },
    include: { _count: { select: { redemptions: true } } },
  });
  if (!existing) {
    throw new ApiError(404, 'Coupon not found', { code: 'COUPON_NOT_FOUND' });
  }

  if (existing._count.redemptions > 0) {
    await prisma.coupon.update({ where: { id }, data: { status: 'Inactive' } });
  } else {
    await prisma.coupon.delete({ where: { id } });
  }

  await recordAuditLog({
    actorUserId: actorUser?.id || null,
    action: 'COUPON_DELETED',
    entityType: 'Coupon',
    entityId: id,
    summary: `Removed/deactivated coupon "${existing.code}"`,
  });
};

// ============================================================================
// CAMPAIGNS
// ============================================================================

const formatCampaign = (c) => ({
  id: c.id,
  _id: c.id,
  name: c.name,
  description: c.description || '',
  banner: c.bannerUrl || null,
  bannerUrl: c.bannerUrl || null,
  bannerPublicId: c.bannerPublicId || null,
  bannerStorageProvider: c.bannerStorageProvider || null,
  runTime: c.runTimeLabel || '',
  runTimeLabel: c.runTimeLabel || '',
  startsAt: c.startsAt,
  endsAt: c.endsAt,
  productsCount: c.productsCount,
  revenue: Number(c.revenue),
  orders: c.ordersCount,
  ordersCount: c.ordersCount,
  roas: Number(c.roas),
  status: c.status,
  createdAt: c.createdAt,
});

export const listCampaigns = async () => {
  const campaigns = await prisma.campaign.findMany({
    orderBy: { createdAt: 'desc' },
  });
  return campaigns.map(formatCampaign);
};

export const createCampaign = async (input) => {
  const nextBannerUrl = input.bannerUrl || input.banner || null;
  const created = await prisma.campaign.create({
    data: {
      name: input.name.trim(),
      description: input.description || null,
      bannerUrl: nextBannerUrl,
      bannerPublicId: input.bannerPublicId || null,
      bannerStorageProvider:
        input.bannerStorageProvider || (isLocalUploadPath(nextBannerUrl) ? 'local' : null),
      runTimeLabel: input.runTimeLabel || input.runTime || null,
      startsAt: input.startsAt ? new Date(input.startsAt) : null,
      endsAt: input.endsAt ? new Date(input.endsAt) : null,
      productsCount: Number(input.productsCount) || 0,
      status: input.status || 'Active',
    },
  });
  return formatCampaign(created);
};

export const updateCampaign = async (id, input) => {
  const existing = await prisma.campaign.findUnique({ where: { id } });
  if (!existing) {
    throw new ApiError(404, 'Campaign not found', { code: 'CAMPAIGN_NOT_FOUND' });
  }

  const hasBannerChange = input.bannerUrl !== undefined || input.banner !== undefined;
  const nextBannerUrl = hasBannerChange ? (input.bannerUrl ?? input.banner ?? null) : existing.bannerUrl;
  const nextBannerPublicId =
    input.bannerPublicId !== undefined
      ? input.bannerPublicId
      : hasBannerChange && nextBannerUrl !== existing.bannerUrl
      ? null
      : existing.bannerPublicId;
  const nextBannerStorageProvider =
    input.bannerStorageProvider !== undefined
      ? input.bannerStorageProvider
      : hasBannerChange && nextBannerUrl !== existing.bannerUrl
      ? (isLocalUploadPath(nextBannerUrl) ? 'local' : null)
      : existing.bannerStorageProvider;

  const isReplacingBanner =
    hasBannerChange &&
    existing.bannerUrl &&
    existing.bannerUrl !== nextBannerUrl &&
    (!nextBannerPublicId || nextBannerPublicId !== existing.bannerPublicId);

  let cleanupTaskIds = [];
  const updated = await prisma.$transaction(async (tx) => {
    const row = await tx.campaign.update({
      where: { id },
      data: {
        ...(input.name !== undefined ? { name: input.name.trim() } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(hasBannerChange
          ? {
              bannerUrl: nextBannerUrl,
              bannerPublicId: nextBannerPublicId,
              bannerStorageProvider: nextBannerStorageProvider,
            }
          : {}),
        ...(input.runTimeLabel !== undefined || input.runTime !== undefined
          ? { runTimeLabel: input.runTimeLabel ?? input.runTime ?? null }
          : {}),
        ...(input.startsAt !== undefined ? { startsAt: input.startsAt ? new Date(input.startsAt) : null } : {}),
        ...(input.endsAt !== undefined ? { endsAt: input.endsAt ? new Date(input.endsAt) : null } : {}),
        ...(input.productsCount !== undefined ? { productsCount: Number(input.productsCount) } : {}),
        ...(input.status !== undefined ? { status: input.status } : {}),
      },
    });

    if (isReplacingBanner) {
      cleanupTaskIds = await enqueueMediaCleanupTasks(
        tx,
        [
          {
            url: existing.bannerUrl,
            publicId: existing.bannerPublicId,
            storageProvider: existing.bannerStorageProvider,
          },
        ],
        { entityType: 'Campaign', entityId: id }
      );
    }

    return row;
  });

  if (cleanupTaskIds.length > 0) {
    try {
      await processMediaCleanupTasks(cleanupTaskIds);
    } catch {
      // Pending cleanup remains tracked
    }
  }

  return formatCampaign(updated);
};

export const deleteCampaign = async (id) => {
  const existing = await prisma.campaign.findUnique({ where: { id } });
  if (!existing) {
    throw new ApiError(404, 'Campaign not found', { code: 'CAMPAIGN_NOT_FOUND' });
  }

  let cleanupTaskIds = [];
  await prisma.$transaction(async (tx) => {
    if (existing.bannerUrl || existing.bannerPublicId) {
      cleanupTaskIds = await enqueueMediaCleanupTasks(
        tx,
        [
          {
            url: existing.bannerUrl,
            publicId: existing.bannerPublicId,
            storageProvider: existing.bannerStorageProvider,
          },
        ],
        { entityType: 'Campaign', entityId: id }
      );
    }
    await tx.campaign.delete({ where: { id } });
  });

  if (cleanupTaskIds.length > 0) {
    try {
      await processMediaCleanupTasks(cleanupTaskIds);
    } catch {
      // Pending cleanup remains tracked
    }
  }
};

// ============================================================================
// FLASH SALES
// ============================================================================

const FLASH_SALE_INCLUDE = {
  items: {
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
};

const formatFlashSale = (fs) => ({
  id: fs.id,
  campaignId: fs.campaignId,
  title: fs.title,
  description: fs.description || '',
  startsAt: fs.startsAt,
  endsAt: fs.endsAt,
  isActive: fs.isActive,
  items: (fs.items || []).map((item) => ({
    id: item.id,
    productId: item.productId,
    salePrice: item.salePrice !== null ? Number(item.salePrice) : null,
    stockCap: item.stockCap,
    soldCount: item.soldCount,
    soldPercent: item.soldPercent,
    product: formatProduct(item.product),
  })),
});

export const listActiveFlashSales = async () => {
  const now = new Date();
  const sales = await prisma.flashSale.findMany({
    where: {
      isActive: true,
      startsAt: { lte: now },
      endsAt: { gte: now },
    },
    include: FLASH_SALE_INCLUDE,
    orderBy: { endsAt: 'asc' },
  });
  return sales.map(formatFlashSale);
};

export const listAllFlashSales = async () => {
  const sales = await prisma.flashSale.findMany({
    include: FLASH_SALE_INCLUDE,
    orderBy: { createdAt: 'desc' },
  });
  return sales.map(formatFlashSale);
};

export const createFlashSale = async (input) => {
  const startsAt = new Date(input.startsAt);
  const endsAt = new Date(input.endsAt);
  if (Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime()) || endsAt <= startsAt) {
    throw new ApiError(422, 'Flash sale end time must be after start time', {
      code: 'VALIDATION_ERROR',
    });
  }

  const created = await prisma.flashSale.create({
    data: {
      title: input.title.trim(),
      description: input.description || null,
      campaignId: input.campaignId || null,
      startsAt,
      endsAt,
      isActive: input.isActive !== undefined ? Boolean(input.isActive) : true,
    },
    include: FLASH_SALE_INCLUDE,
  });

  return formatFlashSale(created);
};

export const updateFlashSale = async (id, input) => {
  const existing = await prisma.flashSale.findUnique({ where: { id } });
  if (!existing) {
    throw new ApiError(404, 'Flash sale not found', { code: 'FLASH_SALE_NOT_FOUND' });
  }

  const startsAt = input.startsAt ? new Date(input.startsAt) : existing.startsAt;
  const endsAt = input.endsAt ? new Date(input.endsAt) : existing.endsAt;
  if (endsAt <= startsAt) {
    throw new ApiError(422, 'Flash sale end time must be after start time', {
      code: 'VALIDATION_ERROR',
    });
  }

  const updated = await prisma.flashSale.update({
    where: { id },
    data: {
      ...(input.title !== undefined ? { title: input.title.trim() } : {}),
      ...(input.description !== undefined ? { description: input.description } : {}),
      ...(input.startsAt !== undefined ? { startsAt } : {}),
      ...(input.endsAt !== undefined ? { endsAt } : {}),
      ...(input.isActive !== undefined ? { isActive: Boolean(input.isActive) } : {}),
    },
    include: FLASH_SALE_INCLUDE,
  });

  return formatFlashSale(updated);
};

export const deleteFlashSale = async (id) => {
  const existing = await prisma.flashSale.findUnique({ where: { id } });
  if (!existing) {
    throw new ApiError(404, 'Flash sale not found', { code: 'FLASH_SALE_NOT_FOUND' });
  }
  await prisma.flashSale.delete({ where: { id } });
};

export const upsertFlashSaleItem = async (flashSaleId, { productId, salePrice, stockCap }) => {
  const [fs, product] = await Promise.all([
    prisma.flashSale.findUnique({ where: { id: flashSaleId } }),
    prisma.product.findUnique({ where: { id: productId } }),
  ]);

  if (!fs) throw new ApiError(404, 'Flash sale not found', { code: 'FLASH_SALE_NOT_FOUND' });
  if (!product) throw new ApiError(404, 'Product not found', { code: 'PRODUCT_NOT_FOUND' });

  if (salePrice !== undefined && (Number(salePrice) <= 0 || Number(salePrice) > Number(product.price))) {
    throw new ApiError(
      422,
      'Flash sale price must be positive and not exceed the product regular price',
      { code: 'INVALID_SALE_PRICE' }
    );
  }

  await prisma.$transaction([
    prisma.flashSaleItem.upsert({
      where: { flashSaleId_productId: { flashSaleId, productId } },
      update: {
        salePrice: salePrice !== undefined ? Number(salePrice) : null,
        stockCap: stockCap !== undefined ? Number(stockCap) : null,
      },
      create: {
        flashSaleId,
        productId,
        salePrice: salePrice !== undefined ? Number(salePrice) : null,
        stockCap: stockCap !== undefined ? Number(stockCap) : null,
      },
    }),
    prisma.product.update({
      where: { id: productId },
      data: { flashSale: true },
    }),
  ]);

  const updated = await prisma.flashSale.findUnique({
    where: { id: flashSaleId },
    include: FLASH_SALE_INCLUDE,
  });
  return formatFlashSale(updated);
};

export const removeFlashSaleItem = async (flashSaleId, productId) => {
  await prisma.flashSaleItem.deleteMany({
    where: { flashSaleId, productId },
  });
  const remainingCount = await prisma.flashSaleItem.count({ where: { productId } });
  if (remainingCount === 0) {
    await prisma.product.update({
      where: { id: productId },
      data: { flashSale: false },
    });
  }
};

// ============================================================================
// AFFILIATES & PAYOUTS
// ============================================================================

const formatAffiliate = (aff) => ({
  id: aff.id,
  _id: aff.id,
  name: aff.name,
  partnerCode: aff.partnerCode,
  email: aff.email || '',
  category: aff.category,
  commissionRate: Number(aff.commissionRate),
  clicks: aff.clicks,
  orders: aff.ordersCount,
  ordersCount: aff.ordersCount,
  revenueGenerated: Number(aff.revenueGenerated),
  payoutBalance: Number(aff.payoutBalance),
  status: aff.status,
  payouts: (aff.payouts || []).map((p) => ({ ...p, amount: Number(p.amount) })),
  createdAt: aff.createdAt,
});

export const listAffiliates = async () => {
  const list = await prisma.affiliate.findMany({
    include: { payouts: { orderBy: { createdAt: 'desc' }, take: 10 } },
    orderBy: { createdAt: 'desc' },
  });
  return list.map(formatAffiliate);
};

export const createAffiliate = async (input) => {
  const partnerCode = (input.partnerCode || input.name.slice(0, 6) + Date.now().toString().slice(-3))
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');

  const existing = await prisma.affiliate.findUnique({ where: { partnerCode } });
  if (existing) {
    throw new ApiError(409, 'Partner code already exists', { code: 'PARTNER_CODE_EXISTS' });
  }

  const created = await prisma.affiliate.create({
    data: {
      name: input.name.trim(),
      partnerCode,
      email: input.email || null,
      category: input.category || 'Fashion Influencer',
      commissionRate: Number(input.commissionRate ?? 10),
      status: input.status || 'Active',
    },
    include: { payouts: true },
  });

  return formatAffiliate(created);
};

export const updateAffiliate = async (id, input) => {
  const existing = await prisma.affiliate.findUnique({ where: { id } });
  if (!existing) {
    throw new ApiError(404, 'Affiliate not found', { code: 'AFFILIATE_NOT_FOUND' });
  }

  const updated = await prisma.affiliate.update({
    where: { id },
    data: {
      ...(input.name !== undefined ? { name: input.name.trim() } : {}),
      ...(input.category !== undefined ? { category: input.category } : {}),
      ...(input.commissionRate !== undefined ? { commissionRate: Number(input.commissionRate) } : {}),
      ...(input.status !== undefined ? { status: input.status } : {}),
    },
    include: { payouts: true },
  });

  return formatAffiliate(updated);
};

export const createAffiliatePayout = async (affiliateId, { amount, referenceCode, status }, actorUser) => {
  const payoutAmt = roundCurrency(amount);
  if (payoutAmt <= 0) {
    throw new ApiError(422, 'Payout amount must be positive', { code: 'VALIDATION_ERROR' });
  }

  const result = await prisma.$transaction(async (tx) => {
    const updatedBalance = await tx.affiliate.updateMany({
      where: {
        id: affiliateId,
        payoutBalance: { gte: payoutAmt },
      },
      data: {
        payoutBalance: { decrement: payoutAmt },
      },
    });

    if (updatedBalance.count === 0) {
      const exists = await tx.affiliate.findUnique({ where: { id: affiliateId } });
      if (!exists) {
        throw new ApiError(404, 'Affiliate not found', { code: 'AFFILIATE_NOT_FOUND' });
      }
      throw new ApiError(409, 'Payout amount exceeds available affiliate balance', {
        code: 'INSUFFICIENT_PAYOUT_BALANCE',
      });
    }

    const payout = await tx.affiliatePayout.create({
      data: {
        affiliateId,
        amount: payoutAmt,
        referenceCode: referenceCode || `PAYOUT-${Date.now().toString().slice(-6)}`,
        status: status === 'Processed' ? 'Processed' : 'Pending',
        paidAt: status === 'Processed' ? new Date() : null,
      },
    });

    await recordAuditLog(
      {
        actorUserId: actorUser.id,
        action: 'AFFILIATE_PAYOUT_CREATED',
        entityType: 'AffiliatePayout',
        entityId: payout.id,
        summary: `Recorded affiliate payout ₹${payoutAmt}`,
      },
      tx
    );

    return payout;
  });

  return { ...result, amount: Number(result.amount) };
};
