import { prisma } from '../config/database.js';
import { ApiError } from '../utils/ApiError.js';
import { slugify } from '../utils/formatters.js';
import { recordAuditLog } from './audit.service.js';
import {
  enqueueMediaCleanupTasks,
  isLocalUploadPath,
  processMediaCleanupTasks,
} from './mediaLifecycle.service.js';

const formatCollection = (col) => ({
  id: col.id,
  _id: col.id,
  title: col.title,
  slug: col.slug,
  badge: col.badge || '',
  banner: col.bannerUrl || null,
  bannerUrl: col.bannerUrl || null,
  bannerPublicId: col.bannerPublicId || null,
  bannerStorageProvider: col.bannerStorageProvider || null,
  description: col.description || '',
  isActive: col.isActive,
  productsCount: col._count?.collectionProducts ?? col.collectionProducts?.length ?? 0,
  ...(col.collectionProducts
    ? {
        products: col.collectionProducts.map((cp) => ({
          id: cp.product.id,
          _id: cp.product.id,
          name: cp.product.name,
          slug: cp.product.slug,
          sku: cp.product.sku,
          price: Number(cp.product.price),
          compareAtPrice: cp.product.compareAtPrice ? Number(cp.product.compareAtPrice) : null,
          stock: cp.product.stock,
          status: cp.product.status,
          sortOrder: cp.sortOrder,
          images: cp.product.images?.map((img) => img.url) || [],
        })),
      }
    : {}),
  createdAt: col.createdAt,
  updatedAt: col.updatedAt,
});

export const listCollections = async (query = {}) => {
  const where = {};
  if (query.includeInactive !== 'true' && query.includeInactive !== true) {
    where.isActive = true;
  }

  const collections = await prisma.collection.findMany({
    where,
    include: {
      _count: { select: { collectionProducts: true } },
    },
    orderBy: { createdAt: 'desc' },
  });

  return collections.map(formatCollection);
};

export const getCollectionByIdOrSlug = async (idOrSlug) => {
  const col = await prisma.collection.findFirst({
    where: { OR: [{ id: idOrSlug }, { slug: idOrSlug }] },
    include: {
      _count: { select: { collectionProducts: true } },
      collectionProducts: {
        orderBy: { sortOrder: 'asc' },
        include: {
          product: {
            include: {
              images: { orderBy: { sortOrder: 'asc' }, take: 1 },
            },
          },
        },
      },
    },
  });

  if (!col) {
    throw new ApiError(404, 'Collection not found', { code: 'COLLECTION_NOT_FOUND' });
  }

  return formatCollection(col);
};

export const createCollection = async (input, actorUser) => {
  const slug = slugify(input.slug || input.title);
  if (!slug) {
    throw new ApiError(422, 'Valid collection title is required', {
      code: 'VALIDATION_ERROR',
    });
  }

  const existing = await prisma.collection.findUnique({ where: { slug } });
  if (existing) {
    throw new ApiError(409, 'Collection with this slug already exists', {
      code: 'COLLECTION_EXISTS',
    });
  }

  const nextBannerUrl = input.bannerUrl || input.banner || null;
  const col = await prisma.collection.create({
    data: {
      title: input.title.trim(),
      slug,
      badge: input.badge || null,
      bannerUrl: nextBannerUrl,
      bannerPublicId: input.bannerPublicId || null,
      bannerStorageProvider:
        input.bannerStorageProvider || (isLocalUploadPath(nextBannerUrl) ? 'local' : null),
      description: input.description || null,
      isActive: input.isActive !== undefined ? Boolean(input.isActive) : true,
    },
    include: { _count: { select: { collectionProducts: true } } },
  });

  await recordAuditLog({
    actorUserId: actorUser?.id || null,
    action: 'COLLECTION_CREATED',
    entityType: 'Collection',
    entityId: col.id,
    summary: `Created collection "${col.title}"`,
  });

  return formatCollection(col);
};

export const updateCollection = async (id, input, actorUser) => {
  const existing = await prisma.collection.findUnique({ where: { id } });
  if (!existing) {
    throw new ApiError(404, 'Collection not found', { code: 'COLLECTION_NOT_FOUND' });
  }

  const nextSlug = input.slug ? slugify(input.slug) : input.title ? slugify(input.title) : undefined;
  if (nextSlug) {
    const conflict = await prisma.collection.findFirst({
      where: { id: { not: id }, slug: nextSlug },
    });
    if (conflict) {
      throw new ApiError(409, 'Another collection uses this slug', {
        code: 'COLLECTION_EXISTS',
      });
    }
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
  const col = await prisma.$transaction(async (tx) => {
    const row = await tx.collection.update({
      where: { id },
      data: {
        ...(input.title !== undefined ? { title: input.title.trim() } : {}),
        ...(nextSlug !== undefined ? { slug: nextSlug } : {}),
        ...(input.badge !== undefined ? { badge: input.badge } : {}),
        ...(hasBannerChange
          ? {
              bannerUrl: nextBannerUrl,
              bannerPublicId: nextBannerPublicId,
              bannerStorageProvider: nextBannerStorageProvider,
            }
          : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.isActive !== undefined ? { isActive: Boolean(input.isActive) } : {}),
      },
      include: { _count: { select: { collectionProducts: true } } },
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
        { entityType: 'Collection', entityId: id }
      );
    }

    await recordAuditLog(
      {
        actorUserId: actorUser?.id || null,
        action: 'COLLECTION_UPDATED',
        entityType: 'Collection',
        entityId: row.id,
        summary: `Updated collection "${row.title}"`,
      },
      tx
    );

    return row;
  });

  if (cleanupTaskIds.length > 0) {
    try {
      await processMediaCleanupTasks(cleanupTaskIds);
    } catch {
      // Pending cleanup remains tracked
    }
  }

  return formatCollection(col);
};

export const deleteCollection = async (id, actorUser) => {
  const existing = await prisma.collection.findUnique({ where: { id } });
  if (!existing) {
    throw new ApiError(404, 'Collection not found', { code: 'COLLECTION_NOT_FOUND' });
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
        { entityType: 'Collection', entityId: id }
      );
    }

    await tx.collection.delete({ where: { id } });

    await recordAuditLog(
      {
        actorUserId: actorUser?.id || null,
        action: 'COLLECTION_DELETED',
        entityType: 'Collection',
        entityId: id,
        summary: `Deleted collection "${existing.title}"`,
      },
      tx
    );
  });

  if (cleanupTaskIds.length > 0) {
    try {
      await processMediaCleanupTasks(cleanupTaskIds);
    } catch {
      // Pending cleanup remains tracked
    }
  }
};

export const addProductsToCollection = async (collectionId, productIds = []) => {
  const collection = await prisma.collection.findUnique({ where: { id: collectionId } });
  if (!collection) {
    throw new ApiError(404, 'Collection not found', { code: 'COLLECTION_NOT_FOUND' });
  }

  const products = await prisma.product.findMany({
    where: { id: { in: productIds } },
    select: { id: true },
  });

  if (products.length !== productIds.length) {
    throw new ApiError(404, 'One or more products were not found', {
      code: 'PRODUCT_NOT_FOUND',
    });
  }

  await prisma.collectionProduct.createMany({
    data: productIds.map((pid, index) => ({
      collectionId,
      productId: pid,
      sortOrder: index,
    })),
    skipDuplicates: true,
  });

  return getCollectionByIdOrSlug(collectionId);
};

export const removeProductFromCollection = async (collectionId, productId) => {
  const existing = await prisma.collectionProduct.findUnique({
    where: {
      collectionId_productId: { collectionId, productId },
    },
  });
  if (!existing) {
    throw new ApiError(404, 'Product is not in this collection', {
      code: 'COLLECTION_PRODUCT_NOT_FOUND',
    });
  }

  await prisma.collectionProduct.delete({
    where: { collectionId_productId: { collectionId, productId } },
  });

  return getCollectionByIdOrSlug(collectionId);
};

export const reorderCollectionProducts = async (collectionId, orderedProductIds = []) => {
  const collection = await prisma.collection.findUnique({ where: { id: collectionId } });
  if (!collection) {
    throw new ApiError(404, 'Collection not found', { code: 'COLLECTION_NOT_FOUND' });
  }

  await prisma.$transaction(
    orderedProductIds.map((pid, idx) =>
      prisma.collectionProduct.updateMany({
        where: { collectionId, productId: pid },
        data: { sortOrder: idx },
      })
    )
  );

  return getCollectionByIdOrSlug(collectionId);
};
