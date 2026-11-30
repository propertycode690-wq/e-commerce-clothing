import { prisma } from '../config/database.js';
import { ApiError } from '../utils/ApiError.js';
import { ROLES } from '../utils/constants.js';
import { buildPaginationMeta, parsePagination } from '../utils/pagination.js';
import { recordAuditLog } from './audit.service.js';
import { createNotification } from './notification.service.js';

export const getInventoryOverview = async (query = {}) => {
  const filter = (query.filter || 'all').toLowerCase();

  const products = await prisma.product.findMany({
    where: { status: { not: 'Archived' } },
    select: {
      id: true,
      name: true,
      sku: true,
      stock: true,
      lowStockThreshold: true,
      status: true,
      category: { select: { name: true } },
      variants: {
        select: { id: true, sku: true, size: true, color: true, stock: true },
      },
    },
    orderBy: [{ stock: 'asc' }, { name: 'asc' }],
  });

  const lowStockItems = [];
  const outOfStockItems = [];
  let inStockCount = 0;

  for (const p of products) {
    if (p.stock === 0) {
      outOfStockItems.push(p);
    } else if (p.stock <= p.lowStockThreshold) {
      lowStockItems.push(p);
    } else {
      inStockCount += 1;
    }
  }

  let items = products;
  if (filter === 'low_stock') items = lowStockItems;
  if (filter === 'out_of_stock') items = outOfStockItems;

  return {
    summary: {
      totalSkus: products.length,
      inStockCount,
      lowStockCount: lowStockItems.length,
      outOfStockCount: outOfStockItems.length,
    },
    items,
  };
};

export const listInventoryMovements = async (query = {}) => {
  const { page, limit, skip } = parsePagination(query, { page: 1, limit: 25, maxLimit: 100 });
  const where = {};

  if (query.productId) where.productId = query.productId;
  if (query.variantId) where.variantId = query.variantId;
  if (query.movementType) where.movementType = query.movementType;
  if (query.startDate || query.endDate) {
    where.createdAt = {};
    if (query.startDate) where.createdAt.gte = new Date(query.startDate);
    if (query.endDate) where.createdAt.lte = new Date(query.endDate);
  }

  const [total, movements] = await Promise.all([
    prisma.inventoryMovement.count({ where }),
    prisma.inventoryMovement.findMany({
      where,
      include: {
        product: { select: { id: true, name: true, sku: true } },
        variant: { select: { id: true, sku: true, size: true, color: true } },
      },
      orderBy: { createdAt: 'desc' },
      skip,
      take: limit,
    }),
  ]);

  return {
    movements,
    meta: buildPaginationMeta({ page, limit, total }),
  };
};

/**
 * Atomically adjusts stock inside a transaction and logs InventoryMovement.
 * Prevents negative stock via conditional atomic updates.
 */
export const applyStockAdjustment = async (
  {
    productId,
    variantId = null,
    orderId = null,
    quantityDelta,
    movementType = 'Manual_Adjustment',
    reference = null,
    note = null,
  },
  actorUser = null,
  txClient = null
) => {
  const delta = Number(quantityDelta);
  if (!Number.isInteger(delta) || delta === 0) {
    throw new ApiError(422, 'quantityDelta must be a non-zero integer', {
      code: 'VALIDATION_ERROR',
    });
  }

  const execute = async (tx) => {
    const product = await tx.product.findUnique({
      where: { id: productId },
      select: { id: true, name: true, stock: true, lowStockThreshold: true },
    });

    if (!product) {
      throw new ApiError(404, 'Product not found', { code: 'PRODUCT_NOT_FOUND' });
    }

    let stockBefore = product.stock;
    let stockAfter = product.stock + delta;

    if (variantId) {
      const variant = await tx.productVariant.findFirst({
        where: { id: variantId, productId },
        select: { id: true, stock: true, size: true, color: true },
      });
      if (!variant) {
        throw new ApiError(404, 'Product variant not found', {
          code: 'VARIANT_NOT_FOUND',
        });
      }

      stockBefore = variant.stock;
      stockAfter = variant.stock + delta;

      if (delta < 0) {
        const deduct = Math.abs(delta);
        const updated = await tx.productVariant.updateMany({
          where: { id: variantId, stock: { gte: deduct } },
          data: { stock: { decrement: deduct } },
        });
        if (updated.count === 0) {
          throw new ApiError(
            409,
            `Insufficient variant stock for ${product.name} (${variant.size}/${variant.color})`,
            { code: 'INSUFFICIENT_STOCK' }
          );
        }
      } else {
        await tx.productVariant.update({
          where: { id: variantId },
          data: { stock: { increment: delta } },
        });
      }

      // Sync aggregate product stock from variants
      const agg = await tx.productVariant.aggregate({
        where: { productId },
        _sum: { stock: true },
      });
      const nextProductStock = agg._sum.stock ?? 0;
      await tx.product.update({
        where: { id: productId },
        data: { stock: nextProductStock },
      });
    } else {
      if (delta < 0) {
        const deduct = Math.abs(delta);
        const updated = await tx.product.updateMany({
          where: { id: productId, stock: { gte: deduct } },
          data: { stock: { decrement: deduct } },
        });
        if (updated.count === 0) {
          throw new ApiError(409, `Insufficient stock for ${product.name}`, {
            code: 'INSUFFICIENT_STOCK',
          });
        }
      } else {
        await tx.product.update({
          where: { id: productId },
          data: { stock: { increment: delta } },
        });
      }
    }

    const movement = await tx.inventoryMovement.create({
      data: {
        productId,
        variantId,
        orderId,
        movementType,
        quantityDelta: delta,
        stockBefore,
        stockAfter,
        reference,
        note,
      },
    });

    const latestProduct = await tx.product.findUnique({
      where: { id: productId },
      select: { stock: true, lowStockThreshold: true, name: true },
    });

    if (
      delta < 0 &&
      latestProduct &&
      latestProduct.stock <= latestProduct.lowStockThreshold
    ) {
      await createNotification(
        {
          targetRole: ROLES.ADMIN,
          title: latestProduct.stock === 0 ? 'Out of Stock Alert' : 'Low Stock Alert',
          message: `${latestProduct.name} now has ${latestProduct.stock} units remaining in boutique inventory.`,
          type: 'stock',
        },
        tx
      );
    }

    if (actorUser && movementType === 'Manual_Adjustment') {
      await recordAuditLog(
        {
          actorUserId: actorUser.id,
          action: 'INVENTORY_ADJUSTED',
          entityType: 'Product',
          entityId: productId,
          summary: `Adjusted stock for "${product.name}" by ${delta > 0 ? `+${delta}` : delta}`,
          metadata: { variantId, stockBefore, stockAfter, reference },
        },
        tx
      );
    }

    return {
      movement,
      productStock: latestProduct?.stock ?? stockAfter,
    };
  };

  if (txClient) {
    return execute(txClient);
  }
  return prisma.$transaction(execute);
};
