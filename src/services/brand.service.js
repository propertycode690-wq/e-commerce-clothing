import { prisma } from '../config/database.js';
import { ApiError } from '../utils/ApiError.js';
import { slugify } from '../utils/formatters.js';
import { recordAuditLog } from './audit.service.js';

const formatBrand = (brand) => ({
  id: brand.id,
  _id: brand.id,
  name: brand.name,
  slug: brand.slug,
  logo: brand.logoUrl || null,
  logoUrl: brand.logoUrl || null,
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

  const brand = await prisma.brand.create({
    data: {
      name: input.name.trim(),
      slug,
      logoUrl: input.logoUrl || input.logo || null,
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

  const brand = await prisma.brand.update({
    where: { id },
    data: {
      ...(input.name !== undefined ? { name: input.name.trim() } : {}),
      ...(nextSlug !== undefined ? { slug: nextSlug } : {}),
      ...(input.logoUrl !== undefined || input.logo !== undefined
        ? { logoUrl: input.logoUrl ?? input.logo ?? null }
        : {}),
      ...(input.description !== undefined ? { description: input.description } : {}),
      ...(input.verified !== undefined ? { verified: Boolean(input.verified) } : {}),
    },
    include: { _count: { select: { products: true } } },
  });

  await recordAuditLog({
    actorUserId: actorUser?.id || null,
    action: 'BRAND_UPDATED',
    entityType: 'Brand',
    entityId: brand.id,
    summary: `Updated brand "${brand.name}"`,
  });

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

  await prisma.brand.delete({ where: { id } });

  await recordAuditLog({
    actorUserId: actorUser?.id || null,
    action: 'BRAND_DELETED',
    entityType: 'Brand',
    entityId: id,
    summary: `Deleted brand "${existing.name}"`,
  });
};
