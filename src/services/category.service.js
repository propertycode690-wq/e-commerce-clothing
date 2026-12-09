import { prisma } from '../config/database.js';
import { ApiError } from '../utils/ApiError.js';
import { slugify } from '../utils/formatters.js';
import { recordAuditLog } from './audit.service.js';
import {
  enqueueMediaCleanupTasks,
  isLocalUploadPath,
  processMediaCleanupTasks,
} from './mediaLifecycle.service.js';

const formatCategory = (cat) => {
  const fallbackImage = cat.products?.[0]?.images?.[0]?.url || null;
  return {
    id: cat.id,
    _id: cat.id,
    name: cat.name,
    slug: cat.slug,
    image: cat.imageUrl || fallbackImage,
    imageUrl: cat.imageUrl || null,
    imagePublicId: cat.imagePublicId || null,
    imageStorageProvider: cat.imageStorageProvider || null,
    description: cat.description || '',
    parentId: cat.parentId || null,
    parent: cat.parent ? { id: cat.parent.id, name: cat.parent.name, slug: cat.parent.slug } : null,
    isActive: cat.isActive,
    sortOrder: cat.sortOrder,
    itemCount: cat._count?.products ?? 0,
    productsCount: cat._count?.products ?? 0,
    createdAt: cat.createdAt,
    updatedAt: cat.updatedAt,
  };
};

export const listCategories = async (query = {}) => {
  const where = {};
  if (query.includeInactive !== 'true' && query.includeInactive !== true) {
    where.isActive = true;
  }

  const categories = await prisma.category.findMany({
    where,
    include: {
      parent: { select: { id: true, name: true, slug: true } },
      _count: { select: { products: true } },
      products: {
        where: { status: 'Published' },
        orderBy: [{ featured: 'desc' }, { createdAt: 'desc' }],
        take: 1,
        select: {
          images: {
            orderBy: { sortOrder: 'asc' },
            take: 1,
            select: { url: true },
          },
        },
      },
    },
    orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
  });

  return categories.map(formatCategory);
};

export const getCategoryByIdOrSlug = async (idOrSlug) => {
  const cat = await prisma.category.findFirst({
    where: {
      OR: [{ id: idOrSlug }, { slug: idOrSlug }],
    },
    include: {
      parent: { select: { id: true, name: true, slug: true } },
      children: { select: { id: true, name: true, slug: true, isActive: true } },
      _count: { select: { products: true } },
    },
  });

  if (!cat) {
    throw new ApiError(404, 'Category not found', { code: 'CATEGORY_NOT_FOUND' });
  }

  return {
    ...formatCategory(cat),
    children: cat.children,
  };
};

const assertNoCircularParent = async (categoryId, parentId) => {
  if (!parentId) return;
  if (categoryId && parentId === categoryId) {
    throw new ApiError(400, 'A category cannot be its own parent', {
      code: 'CIRCULAR_CATEGORY_PARENT',
    });
  }

  let currentId = parentId;
  const visited = new Set(categoryId ? [categoryId] : []);

  while (currentId) {
    if (visited.has(currentId)) {
      throw new ApiError(400, 'Circular category hierarchy detected', {
        code: 'CIRCULAR_CATEGORY_PARENT',
      });
    }
    visited.add(currentId);
    const parent = await prisma.category.findUnique({
      where: { id: currentId },
      select: { id: true, parentId: true },
    });
    if (!parent) {
      throw new ApiError(404, 'Parent category not found', {
        code: 'PARENT_CATEGORY_NOT_FOUND',
      });
    }
    currentId = parent.parentId;
  }
};

export const createCategory = async (input, actorUser) => {
  const slug = slugify(input.slug || input.name);
  if (!slug) {
    throw new ApiError(422, 'Valid category name or slug is required', {
      code: 'VALIDATION_ERROR',
    });
  }

  const existing = await prisma.category.findFirst({
    where: { OR: [{ name: input.name.trim() }, { slug }] },
  });
  if (existing) {
    throw new ApiError(409, 'Category with this name or slug already exists', {
      code: 'CATEGORY_EXISTS',
    });
  }

  if (input.parentId) {
    await assertNoCircularParent(null, input.parentId);
  }

  const nextImageUrl = input.imageUrl || input.image || null;
  const nextImagePublicId = input.imagePublicId || null;
  const nextImageStorageProvider =
    input.imageStorageProvider || (isLocalUploadPath(nextImageUrl) ? 'local' : null);

  const created = await prisma.$transaction(async (tx) => {
    const cat = await tx.category.create({
      data: {
        name: input.name.trim(),
        slug,
        description: input.description || null,
        imageUrl: nextImageUrl,
        imagePublicId: nextImagePublicId,
        imageStorageProvider: nextImageStorageProvider,
        parentId: input.parentId || null,
        isActive: input.isActive !== undefined ? Boolean(input.isActive) : true,
        sortOrder: Number(input.sortOrder) || 0,
      },
      include: {
        parent: { select: { id: true, name: true, slug: true } },
        _count: { select: { products: true } },
      },
    });

    await recordAuditLog(
      {
        actorUserId: actorUser?.id || null,
        action: 'CATEGORY_CREATED',
        entityType: 'Category',
        entityId: cat.id,
        summary: `Created category "${cat.name}"`,
      },
      tx
    );

    return cat;
  });

  return formatCategory(created);
};

export const updateCategory = async (id, input, actorUser) => {
  const existing = await prisma.category.findUnique({ where: { id } });
  if (!existing) {
    throw new ApiError(404, 'Category not found', { code: 'CATEGORY_NOT_FOUND' });
  }

  const nextSlug = input.slug ? slugify(input.slug) : input.name ? slugify(input.name) : undefined;

  if (nextSlug || input.name) {
    const conflict = await prisma.category.findFirst({
      where: {
        id: { not: id },
        OR: [
          ...(input.name ? [{ name: input.name.trim() }] : []),
          ...(nextSlug ? [{ slug: nextSlug }] : []),
        ],
      },
    });
    if (conflict) {
      throw new ApiError(409, 'Another category already uses this name or slug', {
        code: 'CATEGORY_EXISTS',
      });
    }
  }

  if (input.parentId !== undefined) {
    await assertNoCircularParent(id, input.parentId);
  }

  const hasImageChange = input.imageUrl !== undefined || input.image !== undefined;
  const nextImageUrl = hasImageChange ? (input.imageUrl ?? input.image ?? null) : existing.imageUrl;
  const nextImagePublicId =
    input.imagePublicId !== undefined
      ? input.imagePublicId
      : hasImageChange && nextImageUrl !== existing.imageUrl
      ? null
      : existing.imagePublicId;
  const nextImageStorageProvider =
    input.imageStorageProvider !== undefined
      ? input.imageStorageProvider
      : hasImageChange && nextImageUrl !== existing.imageUrl
      ? (isLocalUploadPath(nextImageUrl) ? 'local' : null)
      : existing.imageStorageProvider;

  const isReplacingAsset =
    hasImageChange &&
    existing.imageUrl &&
    existing.imageUrl !== nextImageUrl &&
    (!nextImagePublicId || nextImagePublicId !== existing.imagePublicId);

  let cleanupTaskIds = [];
  const updated = await prisma.$transaction(async (tx) => {
    const row = await tx.category.update({
      where: { id },
      data: {
        ...(input.name !== undefined ? { name: input.name.trim() } : {}),
        ...(nextSlug !== undefined ? { slug: nextSlug } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(hasImageChange
          ? {
              imageUrl: nextImageUrl,
              imagePublicId: nextImagePublicId,
              imageStorageProvider: nextImageStorageProvider,
            }
          : {}),
        ...(input.parentId !== undefined ? { parentId: input.parentId } : {}),
        ...(input.isActive !== undefined ? { isActive: Boolean(input.isActive) } : {}),
        ...(input.sortOrder !== undefined ? { sortOrder: Number(input.sortOrder) } : {}),
      },
      include: {
        parent: { select: { id: true, name: true, slug: true } },
        _count: { select: { products: true } },
      },
    });

    if (isReplacingAsset) {
      cleanupTaskIds = await enqueueMediaCleanupTasks(
        tx,
        [
          {
            url: existing.imageUrl,
            publicId: existing.imagePublicId,
            storageProvider: existing.imageStorageProvider,
          },
        ],
        { entityType: 'Category', entityId: id }
      );
    }

    await recordAuditLog(
      {
        actorUserId: actorUser?.id || null,
        action: 'CATEGORY_UPDATED',
        entityType: 'Category',
        entityId: row.id,
        summary: `Updated category "${row.name}"`,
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

  return formatCategory(updated);
};

export const deleteCategory = async (id, actorUser) => {
  const existing = await prisma.category.findUnique({
    where: { id },
    include: { _count: { select: { products: true, children: true } } },
  });

  if (!existing) {
    throw new ApiError(404, 'Category not found', { code: 'CATEGORY_NOT_FOUND' });
  }

  if (existing._count.products > 0) {
    throw new ApiError(
      409,
      'Cannot delete category while products are assigned to it. Deactivate it or reassign products first.',
      { code: 'CATEGORY_IN_USE' }
    );
  }

  if (existing._count.children > 0) {
    throw new ApiError(
      409,
      'Cannot delete category with child subcategories. Reassign subcategories first.',
      { code: 'CATEGORY_HAS_CHILDREN' }
    );
  }

  let cleanupTaskIds = [];
  await prisma.$transaction(async (tx) => {
    if (existing.imageUrl || existing.imagePublicId) {
      cleanupTaskIds = await enqueueMediaCleanupTasks(
        tx,
        [
          {
            url: existing.imageUrl,
            publicId: existing.imagePublicId,
            storageProvider: existing.imageStorageProvider,
          },
        ],
        { entityType: 'Category', entityId: id }
      );
    }

    await tx.category.delete({ where: { id } });

    await recordAuditLog(
      {
        actorUserId: actorUser?.id || null,
        action: 'CATEGORY_DELETED',
        entityType: 'Category',
        entityId: id,
        summary: `Deleted category "${existing.name}"`,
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
