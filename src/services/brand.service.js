import { prisma } from '../config/database.js';
import { ApiError } from '../utils/ApiError.js';
import { slugify } from '../utils/formatters.js';
import { recordAuditLog } from './audit.service.js';
import {
  enqueueMediaCleanupTasks,
  isLocalUploadPath,
  processMediaCleanupTasks,
} from './mediaLifecycle.service.js';

const formatBrand = (brand) => ({
  id: brand.id,
  _id: brand.id,
  name: brand.name,
  slug: brand.slug,
  logo: brand.logoUrl || null,
  logoUrl: brand.logoUrl || null,
  logoPublicId: brand.logoPublicId || null,
  logoStorageProvider: brand.logoStorageProvider || null,
  description: brand.description || '',
  verified: brand.verified,
  productsCount: brand._count?.products ?? 0,
  createdAt: brand.createdAt,
  updatedAt: brand.updatedAt,
});

export const listBrands = async () => {
  const brands = await prisma.brand.findMany({
    include: { _count: { select: { products: true } } },
    orderBy: { name: 'asc' },
  });
  return brands.map(formatBrand);
};

export const getBrandByIdOrSlug = async (idOrSlug) => {
  const brand = await prisma.brand.findFirst({
    where: { OR: [{ id: idOrSlug }, { slug: idOrSlug }] },
    include: { _count: { select: { products: true } } },
  });

  if (!brand) {
    throw new ApiError(404, 'Brand not found', { code: 'BRAND_NOT_FOUND' });
  }

  return formatBrand(brand);
};

export const createBrand = async (input, actorUser) => {
  const slug = slugify(input.slug || input.name);
  if (!slug) {
    throw new ApiError(422, 'Valid brand name is required', { code: 'VALIDATION_ERROR' });
  }

  const existing = await prisma.brand.findFirst({
    where: { OR: [{ name: input.name.trim() }, { slug }] },
  });
  if (existing) {
    throw new ApiError(409, 'Brand with this name or slug already exists', {
      code: 'BRAND_EXISTS',
    });
  }

  const nextLogoUrl = input.logoUrl || input.logo || null;
  const brand = await prisma.brand.create({
    data: {
      name: input.name.trim(),
      slug,
      logoUrl: nextLogoUrl,
      logoPublicId: input.logoPublicId || null,
      logoStorageProvider:
        input.logoStorageProvider || (isLocalUploadPath(nextLogoUrl) ? 'local' : null),
      description: input.description || null,
      verified: input.verified !== undefined ? Boolean(input.verified) : true,
    },
    include: { _count: { select: { products: true } } },
  });

  await recordAuditLog({
    actorUserId: actorUser?.id || null,
    action: 'BRAND_CREATED',
    entityType: 'Brand',
    entityId: brand.id,
    summary: `Created brand "${brand.name}"`,
  });

  return formatBrand(brand);
};

export const updateBrand = async (id, input, actorUser) => {
  const existing = await prisma.brand.findUnique({ where: { id } });
  if (!existing) {
    throw new ApiError(404, 'Brand not found', { code: 'BRAND_NOT_FOUND' });
  }

  const nextSlug = input.slug ? slugify(input.slug) : input.name ? slugify(input.name) : undefined;
  if (nextSlug || input.name) {
    const conflict = await prisma.brand.findFirst({
      where: {
        id: { not: id },
        OR: [
          ...(input.name ? [{ name: input.name.trim() }] : []),
          ...(nextSlug ? [{ slug: nextSlug }] : []),
        ],
      },
    });
    if (conflict) {
      throw new ApiError(409, 'Another brand already uses this name or slug', {
        code: 'BRAND_EXISTS',
      });
    }
  }

  const hasLogoChange = input.logoUrl !== undefined || input.logo !== undefined;
  const nextLogoUrl = hasLogoChange ? (input.logoUrl ?? input.logo ?? null) : existing.logoUrl;
  const nextLogoPublicId =
    input.logoPublicId !== undefined
      ? input.logoPublicId
      : hasLogoChange && nextLogoUrl !== existing.logoUrl
      ? null
      : existing.logoPublicId;
  const nextLogoStorageProvider =
    input.logoStorageProvider !== undefined
      ? input.logoStorageProvider
      : hasLogoChange && nextLogoUrl !== existing.logoUrl
      ? (isLocalUploadPath(nextLogoUrl) ? 'local' : null)
      : existing.logoStorageProvider;

  const isReplacingLogo =
    hasLogoChange &&
    existing.logoUrl &&
    existing.logoUrl !== nextLogoUrl &&
    (!nextLogoPublicId || nextLogoPublicId !== existing.logoPublicId);

  let cleanupTaskIds = [];
  const brand = await prisma.$transaction(async (tx) => {
    const row = await tx.brand.update({
      where: { id },
      data: {
        ...(input.name !== undefined ? { name: input.name.trim() } : {}),
        ...(nextSlug !== undefined ? { slug: nextSlug } : {}),
        ...(hasLogoChange
          ? {
              logoUrl: nextLogoUrl,
              logoPublicId: nextLogoPublicId,
              logoStorageProvider: nextLogoStorageProvider,
            }
          : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.verified !== undefined ? { verified: Boolean(input.verified) } : {}),
      },
      include: { _count: { select: { products: true } } },
    });

    if (isReplacingLogo) {
      cleanupTaskIds = await enqueueMediaCleanupTasks(
        tx,
        [
          {
            url: existing.logoUrl,
            publicId: existing.logoPublicId,
            storageProvider: existing.logoStorageProvider,
          },
        ],
        { entityType: 'Brand', entityId: id }
      );
    }

    await recordAuditLog(
      {
        actorUserId: actorUser?.id || null,
        action: 'BRAND_UPDATED',
        entityType: 'Brand',
        entityId: row.id,
        summary: `Updated brand "${row.name}"`,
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

  return formatBrand(brand);
};

export const deleteBrand = async (id, actorUser) => {
  const existing = await prisma.brand.findUnique({
    where: { id },
    include: { _count: { select: { products: true } } },
  });
  if (!existing) {
    throw new ApiError(404, 'Brand not found', { code: 'BRAND_NOT_FOUND' });
  }

  if (existing._count.products > 0) {
    throw new ApiError(409, 'Cannot delete brand linked to existing products', {
      code: 'BRAND_IN_USE',
    });
  }

  let cleanupTaskIds = [];
  await prisma.$transaction(async (tx) => {
    if (existing.logoUrl || existing.logoPublicId) {
      cleanupTaskIds = await enqueueMediaCleanupTasks(
        tx,
        [
          {
            url: existing.logoUrl,
            publicId: existing.logoPublicId,
            storageProvider: existing.logoStorageProvider,
          },
        ],
        { entityType: 'Brand', entityId: id }
      );
    }

    await tx.brand.delete({ where: { id } });

    await recordAuditLog(
      {
        actorUserId: actorUser?.id || null,
        action: 'BRAND_DELETED',
        entityType: 'Brand',
        entityId: id,
        summary: `Deleted brand "${existing.name}"`,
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
