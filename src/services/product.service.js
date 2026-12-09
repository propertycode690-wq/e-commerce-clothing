import { prisma } from '../config/database.js';
import { ApiError } from '../utils/ApiError.js';
import { INTERNAL_ROLES, ROLES } from '../utils/constants.js';
import { slugify } from '../utils/formatters.js';
import { buildPaginationMeta, parsePagination } from '../utils/pagination.js';
import { recordAuditLog } from './audit.service.js';
import {
  enqueueMediaCleanupTasks,
  isLocalUploadPath,
  processMediaCleanupTasks,
} from './mediaLifecycle.service.js';
import { createNotification, notifyUsersByRole } from './notification.service.js';

const isValidImageRef = (url = '') => {
  const trimmed = String(url).trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('data:')) return false;
  return (
    trimmed.startsWith('http://') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('/uploads/')
  );
};

const normalizeProductImageEntries = (rawImages = [], existingImages = []) => {
  const existingByPublicId = new Map();
  const existingByUrl = new Map();
  for (const img of existingImages) {
    if (img.publicId) existingByPublicId.set(img.publicId, img);
    if (img.url) existingByUrl.set(img.url, img);
  }

  return rawImages.map((img, idx) => {
    const isObj = typeof img === 'object' && img !== null;
    const url = (isObj ? img.url : img).trim();
    const incomingPublicId = isObj && img.publicId ? String(img.publicId).trim() : null;
    const matched =
      (incomingPublicId ? existingByPublicId.get(incomingPublicId) : null) ||
      existingByUrl.get(url) ||
      null;

    const publicId = incomingPublicId || matched?.publicId || null;
    const storageProvider =
      (isObj && img.storageProvider) ||
      matched?.storageProvider ||
      (isLocalUploadPath(url) ? 'local' : null);

    return {
      url,
      publicId,
      storageProvider,
      format: (isObj && img.format) || matched?.format || null,
      altText: (isObj && img.altText) || matched?.altText || null,
      colorTag: (isObj && img.colorTag !== undefined ? img.colorTag : matched?.colorTag) || null,
      isPrimary: idx === 0,
      sortOrder: idx,
    };
  });
};

const collectRemovedProductImages = (existingImages = [], nextImages = []) => {
  const keptPublicIds = new Set(nextImages.map((i) => i.publicId).filter(Boolean));
  const keptUrls = new Set(nextImages.map((i) => i.url).filter(Boolean));

  return existingImages.filter((oldImg) => {
    if (oldImg.publicId && keptPublicIds.has(oldImg.publicId)) return false;
    if (!oldImg.publicId && oldImg.url && keptUrls.has(oldImg.url)) return false;
    // Also keep if same URL is retained even when publicId was null
    if (oldImg.url && keptUrls.has(oldImg.url)) return false;
    return true;
  });
};

export const formatProduct = (p) => {
  const imagesSorted = Array.isArray(p.images)
    ? [...p.images].sort((a, b) => a.sortOrder - b.sortOrder)
    : [];
  const variants = Array.isArray(p.variants)
    ? p.variants.map((v) => ({
        id: v.id,
        _id: v.id,
        size: v.size,
        color: v.color,
        sku: v.sku,
        stock: v.stock,
        priceOverride: v.priceOverride !== null && v.priceOverride !== undefined ? Number(v.priceOverride) : null,
      }))
    : [];

  const sizes = Array.from(new Set(variants.map((v) => v.size).filter(Boolean)));
  const colors = Array.from(new Set(variants.map((v) => v.color).filter(Boolean)));

  const colorImages = {};
  for (const img of imagesSorted) {
    if (img.colorTag) {
      if (!colorImages[img.colorTag]) colorImages[img.colorTag] = [];
      colorImages[img.colorTag].push(img.url);
    }
  }

  return {
    id: p.id,
    _id: p.id,
    name: p.name,
    slug: p.slug,
    sku: p.sku,
    categoryId: p.categoryId,
    category: p.category?.name || '',
    categorySlug: p.category?.slug || '',
    brandId: p.brandId || null,
    brand: p.brand?.name || '',
    brandSlug: p.brand?.slug || '',
    targetGender: p.targetGender || null,
    description: p.description || '',
    fabric: p.fabric || '',
    fit: p.fit || '',
    price: Number(p.price),
    compareAtPrice: p.compareAtPrice !== null && p.compareAtPrice !== undefined ? Number(p.compareAtPrice) : null,
    costPrice: p.costPrice !== null && p.costPrice !== undefined ? Number(p.costPrice) : null,
    taxPercent: Number(p.taxPercent ?? 5),
    stock: p.stock,
    lowStockThreshold: p.lowStockThreshold,
    status: p.status,
    badge: p.badge || '',
    tags: Array.isArray(p.tags) ? p.tags : [],
    featured: p.featured,
    flashSale: p.flashSale,
    onSale: p.onSale,
    offerCategory: p.offerCategory || '',
    weight: p.weight || '',
    dimensions: p.dimensions || '',
    deliveryDays: p.deliveryDays || '',
    freeShipping: p.freeShipping,
    rating: Number(p.ratingAvg ?? 0),
    ratingAvg: Number(p.ratingAvg ?? 0),
    reviewsCount: p.reviewsCount ?? 0,
    salesCount: p.salesCount ?? 0,
    revenueTotal: Number(p.revenueTotal ?? 0),
    images: imagesSorted.map((img) => img.url),
    imageRecords: imagesSorted,
    colorImages,
    variants,
    sizes,
    colors,
    collections: p.collectionProducts?.map((cp) => ({
      id: cp.collection.id,
      title: cp.collection.title,
      slug: cp.collection.slug,
    })) || [],
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
  };
};

const PRODUCT_INCLUDE = {
  category: { select: { id: true, name: true, slug: true } },
  brand: { select: { id: true, name: true, slug: true } },
  images: { orderBy: { sortOrder: 'asc' } },
  variants: { orderBy: { createdAt: 'asc' } },
  collectionProducts: {
    include: { collection: { select: { id: true, title: true, slug: true } } },
  },
};

const resolveCategoryId = async (categoryInput, { allowAutoCreate = false } = {}) => {
  const val = String(categoryInput || '').trim();
  if (!val) return null;
  const slugVal = slugify(val);
  const cat = await prisma.category.findFirst({
    where: {
      OR: [{ id: val }, { slug: val }, ...(slugVal ? [{ slug: slugVal }] : []), { name: val }],
    },
    select: { id: true },
  });
  if (cat?.id) return cat.id;

  if (!allowAutoCreate) return null;
  // Auto-provision named category when catalog taxonomy is initially unseeded
  const slug = slugVal || `cat-${Date.now()}`;
  try {
    const created = await prisma.category.create({
      data: { name: val, slug, isActive: true },
      select: { id: true },
    });
    return created.id;
  } catch (err) {
    if (err?.code === 'P2002') {
      const retry = await prisma.category.findFirst({
        where: { OR: [{ slug }, { name: val }] },
        select: { id: true },
      });
      return retry?.id || null;
    }
    throw err;
  }
};

const resolveBrandId = async (brandInput, { allowAutoCreate = false } = {}) => {
  const val = String(brandInput || '').trim();
  if (!val) return null;
  const slugVal = slugify(val);
  const brand = await prisma.brand.findFirst({
    where: {
      OR: [{ id: val }, { slug: val }, ...(slugVal ? [{ slug: slugVal }] : []), { name: val }],
    },
    select: { id: true },
  });
  if (brand?.id) return brand.id;

  if (!allowAutoCreate) return null;
  const slug = slugVal || `brand-${Date.now()}`;
  try {
    const created = await prisma.brand.create({
      data: { name: val, slug, verified: true },
      select: { id: true },
    });
    return created.id;
  } catch (err) {
    if (err?.code === 'P2002') {
      const retry = await prisma.brand.findFirst({
        where: { OR: [{ slug }, { name: val }] },
        select: { id: true },
      });
      return retry?.id || null;
    }
    throw err;
  }
};

export const listProducts = async (query = {}, viewerUser = null) => {
  const { page, limit, skip } = parsePagination(query, { page: 1, limit: 24, maxLimit: 100 });
  const isInternal = viewerUser && INTERNAL_ROLES.includes(viewerUser.role);
  const where = {};

  if (!isInternal) {
    where.status = 'Published';
  } else if (query.status && query.status !== 'All') {
    where.status = query.status;
  }

  if (query.search) {
    where.OR = [
      { name: { contains: query.search } },
      { sku: { contains: query.search } },
      { description: { contains: query.search } },
      { fabric: { contains: query.search } },
      { category: { name: { contains: query.search } } },
      { brand: { name: { contains: query.search } } },
    ];
  }

  if (query.category && query.category !== 'All') {
    where.category = {
      OR: [
        { id: query.category },
        { slug: query.category },
        { name: query.category },
      ],
    };
  }

  if (query.brand && query.brand !== 'All') {
    where.brand = {
      OR: [{ id: query.brand }, { slug: query.brand }, { name: query.brand }],
    };
  }

  if (query.collection) {
    where.collectionProducts = {
      some: {
        collection: {
          OR: [{ id: query.collection }, { slug: query.collection }],
        },
      },
    };
  }

  if (query.targetGender) {
    const g = String(query.targetGender).toLowerCase();
    if (g === 'women') {
      where.targetGender = { in: ['women', 'girls'] };
    } else if (g === 'men') {
      where.targetGender = { in: ['men', 'boys'] };
    } else if (g === 'kids') {
      where.targetGender = { in: ['kids_boy', 'kids_girl'] };
    } else {
      where.targetGender = g;
    }
  }

  if (query.fabric) {
    where.fabric = { contains: query.fabric };
  }
  if (query.fit) {
    where.fit = { contains: query.fit };
  }
  if (query.offerCategory) {
    where.offerCategory = query.offerCategory;
  }

  if (query.featured === 'true' || query.featured === true) where.featured = true;
  if (query.onSale === 'true' || query.onSale === true) where.onSale = true;
  if (query.flashSale === 'true' || query.flashSale === true) where.flashSale = true;

  const hasMinPrice =
    query.minPrice !== undefined && query.minPrice !== null && query.minPrice !== '';
  const hasMaxPrice =
    query.maxPrice !== undefined && query.maxPrice !== null && query.maxPrice !== '';
  if (hasMinPrice || hasMaxPrice) {
    where.price = {};
    if (hasMinPrice) {
      where.price.gte = Number(query.minPrice);
    }
    if (hasMaxPrice) {
      where.price.lte = Number(query.maxPrice);
    }
  }

  if (query.size || query.color) {
    where.variants = {
      some: {
        ...(query.size ? { size: query.size } : {}),
        ...(query.color ? { color: query.color } : {}),
        ...(query.availability === 'in_stock' ? { stock: { gt: 0 } } : {}),
      },
    };
  }

  const normAvailability =
    query.availability === 'inStock'
      ? 'in_stock'
      : query.availability === 'outOfStock'
      ? 'out_of_stock'
      : query.availability === 'lowStock'
      ? 'low_stock'
      : query.availability;

  if (normAvailability === 'in_stock') {
    where.stock = { gt: 0 };
  } else if (normAvailability === 'out_of_stock') {
    where.stock = 0;
  }

  let orderBy = [{ salesCount: 'desc' }, { createdAt: 'desc' }];
  switch (query.sort) {
    case 'price':
    case 'price_asc':
      orderBy = [{ price: 'asc' }];
      break;
    case 'price_desc':
      orderBy = [{ price: 'desc' }];
      break;
    case 'rating':
      orderBy = [{ ratingAvg: 'desc' }, { reviewsCount: 'desc' }];
      break;
    case 'newest':
      orderBy = [{ createdAt: 'desc' }];
      break;
    case 'featured':
      orderBy = [{ featured: 'desc' }, { flashSale: 'desc' }, { salesCount: 'desc' }];
      break;
    case 'popular':
    case 'popularity':
    case 'salesCount':
      orderBy = [{ salesCount: 'desc' }];
      break;
    case 'stock':
      orderBy = [{ stock: 'desc' }];
      break;
    default:
      break;
  }

  const [total, items, totalAll, outOfStockCount, inStockList] = await Promise.all([
    prisma.product.count({ where }),
    prisma.product.findMany({
      where,
      include: PRODUCT_INCLUDE,
      orderBy,
      skip,
      take: limit,
    }),
    prisma.product.count({ where: isInternal ? {} : { status: 'Published' } }),
    prisma.product.count({
      where: {
        ...(isInternal ? {} : { status: 'Published' }),
        stock: 0,
      },
    }),
    prisma.product.findMany({
      where: isInternal ? {} : { status: 'Published' },
      select: { stock: true, lowStockThreshold: true },
    }),
  ]);

  let lowStockCount = 0;
  let inStockCount = 0;
  for (const row of inStockList) {
    if (row.stock > 0 && row.stock <= row.lowStockThreshold) lowStockCount += 1;
    else if (row.stock > row.lowStockThreshold) inStockCount += 1;
  }

  return {
    products: items.map(formatProduct),
    stats: {
      totalProducts: totalAll,
      inStock: inStockCount,
      lowStock: lowStockCount,
      outOfStock: outOfStockCount,
    },
    meta: buildPaginationMeta({ page, limit, total }),
  };
};

export const getFeaturedProducts = async (limit = 12) => {
  const items = await prisma.product.findMany({
    where: { status: 'Published', featured: true },
    include: PRODUCT_INCLUDE,
    orderBy: [{ salesCount: 'desc' }, { createdAt: 'desc' }],
    take: limit,
  });
  return items.map(formatProduct);
};

export const getOfferCategories = async () => {
  const offerProducts = await prisma.product.findMany({
    where: {
      status: 'Published',
      OR: [{ onSale: true }, { flashSale: true }],
    },
    include: {
      category: { select: { name: true } },
      images: { orderBy: { sortOrder: 'asc' }, take: 1 },
    },
  });

  const grouped = new Map();
  for (const p of offerProducts) {
    const label = p.offerCategory || p.category?.name || 'Fashion';
    const slug = slugify(label);
    const price = Number(p.price);
    const cmp = p.compareAtPrice ? Number(p.compareAtPrice) : 0;
    const disc = cmp > price ? Math.round(((cmp - price) / cmp) * 100) : 20;

    if (!grouped.has(slug)) {
      grouped.set(slug, {
        name: label,
        slug,
        count: 0,
        maxDiscount: 0,
        image: p.images?.[0]?.url || null,
      });
    }
    const entry = grouped.get(slug);
    entry.count += 1;
    if (disc > entry.maxDiscount) entry.maxDiscount = disc;
    if (!entry.image && p.images?.[0]?.url) entry.image = p.images[0].url;
  }

  return Array.from(grouped.values()).sort((a, b) => b.maxDiscount - a.maxDiscount);
};

export const getProductByIdOrSlug = async (idOrSlug, viewerUser = null) => {
  const isInternal = viewerUser && INTERNAL_ROLES.includes(viewerUser.role);
  const product = await prisma.product.findFirst({
    where: {
      OR: [{ id: idOrSlug }, { slug: idOrSlug }, { sku: idOrSlug }],
      ...(!isInternal ? { status: 'Published' } : {}),
    },
    include: {
      ...PRODUCT_INCLUDE,
      reviews: {
        where: { status: 'Approved' },
        orderBy: { createdAt: 'desc' },
        take: 20,
      },
    },
  });

  if (!product) {
    throw new ApiError(404, 'Product not found', { code: 'PRODUCT_NOT_FOUND' });
  }

  return {
    ...formatProduct(product),
    reviews: product.reviews,
  };
};

export const createProduct = async (input, actorUser) => {
  const categoryId = input.categoryId
    ? await resolveCategoryId(input.categoryId, { allowAutoCreate: false })
    : await resolveCategoryId(input.category, { allowAutoCreate: true });
  if (!categoryId) {
    throw new ApiError(400, 'Valid category or categoryId is required', { code: 'INVALID_CATEGORY' });
  }

  let brandId = null;
  if (input.brandId) {
    brandId = await resolveBrandId(input.brandId, { allowAutoCreate: false });
    if (!brandId) {
      throw new ApiError(400, 'Referenced brand was not found', { code: 'INVALID_BRAND' });
    }
  } else if (input.brand && String(input.brand).trim()) {
    brandId = await resolveBrandId(input.brand, { allowAutoCreate: true });
  }

  const slug = slugify(input.slug || `${input.name}-${input.sku}`);
  const dup = await prisma.product.findFirst({
    where: { OR: [{ slug }, { sku: input.sku.trim() }] },
    select: { id: true },
  });
  if (dup) {
    throw new ApiError(409, 'Product with this SKU or slug already exists', {
      code: 'PRODUCT_EXISTS',
    });
  }

  const rawImages = Array.isArray(input.images) ? input.images : [];
  for (const img of rawImages) {
    const imgUrl = typeof img === 'string' ? img : img?.url;
    if (!isValidImageRef(imgUrl)) {
      throw new ApiError(
        422,
        'Product images must be uploaded URLs or /uploads paths (Base64 data URLs are not allowed)',
        { code: 'INVALID_IMAGE_URL' }
      );
    }
  }

  const normalizedImages = normalizeProductImageEntries(rawImages);
  const rawVariants = Array.isArray(input.variants) ? input.variants : [];
  const variantStockSum = rawVariants.reduce((sum, v) => sum + (Number(v.stock) || 0), 0);
  const initialStock =
    rawVariants.length > 0 ? variantStockSum : Number(input.stock) || 0;

  if (initialStock < 0 || Number(input.price) < 0) {
    throw new ApiError(422, 'Price and stock cannot be negative', {
      code: 'VALIDATION_ERROR',
    });
  }

  const created = await prisma.$transaction(async (tx) => {
    const product = await tx.product.create({
      data: {
        categoryId,
        brandId,
        name: input.name.trim(),
        slug,
        sku: input.sku.trim(),
        targetGender: input.targetGender || null,
        description: input.description || null,
        fabric: input.fabric || null,
        fit: input.fit || null,
        price: Number(input.price),
        compareAtPrice:
          input.compareAtPrice !== undefined && input.compareAtPrice !== null
            ? Number(input.compareAtPrice)
            : null,
        costPrice:
          input.costPrice !== undefined && input.costPrice !== null
            ? Number(input.costPrice)
            : null,
        taxPercent: input.taxPercent !== undefined ? Number(input.taxPercent) : 5.0,
        stock: initialStock,
        lowStockThreshold: input.lowStockThreshold !== undefined ? Number(input.lowStockThreshold) : 10,
        status: input.status || 'Published',
        badge: input.badge || null,
        tags: Array.isArray(input.tags) ? input.tags : [],
        featured: Boolean(input.featured),
        flashSale: Boolean(input.flashSale),
        onSale: Boolean(input.onSale),
        offerCategory: input.offerCategory || null,
        weight: input.weight || null,
        dimensions: input.dimensions || null,
        deliveryDays: input.deliveryDays || null,
        freeShipping: input.freeShipping !== undefined ? Boolean(input.freeShipping) : true,
        images: {
          create: normalizedImages.map((img) => ({
            url: img.url,
            publicId: img.publicId,
            storageProvider: img.storageProvider,
            format: img.format,
            altText: img.altText,
            colorTag: img.colorTag,
            isPrimary: img.isPrimary,
            sortOrder: img.sortOrder,
          })),
        },
        variants: {
          create: rawVariants.map((v) => ({
            size: v.size || 'Free Size',
            color: v.color || 'Default',
            sku: v.sku.trim(),
            stock: Number(v.stock) || 0,
            priceOverride: v.price !== undefined && v.price !== null ? Number(v.price) : null,
          })),
        },
      },
      include: PRODUCT_INCLUDE,
    });

    if (Array.isArray(input.collectionIds) && input.collectionIds.length > 0) {
      await tx.collectionProduct.createMany({
        data: input.collectionIds.map((collectionId, idx) => ({
          collectionId,
          productId: product.id,
          sortOrder: idx,
        })),
        skipDuplicates: true,
      });
    }

    if (initialStock > 0) {
      if (product.variants.length > 0) {
        for (const v of product.variants) {
          if (v.stock > 0) {
            await tx.inventoryMovement.create({
              data: {
                productId: product.id,
                variantId: v.id,
                movementType: 'Restock',
                quantityDelta: v.stock,
                stockBefore: 0,
                stockAfter: v.stock,
                reference: 'INITIAL_STOCK',
                note: 'Initial variant inventory on product creation',
              },
            });
          }
        }
      } else {
        await tx.inventoryMovement.create({
          data: {
            productId: product.id,
            movementType: 'Restock',
            quantityDelta: initialStock,
            stockBefore: 0,
            stockAfter: initialStock,
            reference: 'INITIAL_STOCK',
            note: 'Initial inventory on product creation',
          },
        });
      }
    }

    await recordAuditLog(
      {
        actorUserId: actorUser?.id || null,
        action: 'PRODUCT_CREATED',
        entityType: 'Product',
        entityId: product.id,
        summary: `Created product "${product.name}" (${product.sku})`,
      },
      tx
    );

    if (product.status === 'Published') {
      await notifyUsersByRole(
        ROLES.CUSTOMER,
        {
          title: `New Arrival: ${product.name}`,
          message: `${product.name} (₹${Number(product.price)}) is now live in ${product.category?.name || 'our boutique'}.`,
          type: 'campaign',
        },
        tx
      );
    }

    await createNotification(
      {
        targetRole: ROLES.ADMIN,
        title: `Product Added: ${product.name}`,
        message: `${product.name} (${product.sku}) created with ${initialStock} units (${product.status}).`,
        type: 'stock',
      },
      tx
    );

    return product;
  });

  return formatProduct(created);
};

export const updateProduct = async (id, input, actorUser) => {
  const existing = await prisma.product.findUnique({
    where: { id },
    include: {
      variants: true,
      images: { orderBy: { sortOrder: 'asc' } },
    },
  });

  if (!existing) {
    throw new ApiError(404, 'Product not found', { code: 'PRODUCT_NOT_FOUND' });
  }

  let categoryId;
  if (input.categoryId || input.category) {
    categoryId = input.categoryId
      ? await resolveCategoryId(input.categoryId, { allowAutoCreate: false })
      : await resolveCategoryId(input.category, { allowAutoCreate: true });
    if (!categoryId) {
      throw new ApiError(400, 'Referenced category was not found', { code: 'INVALID_CATEGORY' });
    }
  }

  let brandId;
  if (input.brandId !== undefined || input.brand !== undefined) {
    if (input.brandId === null || input.brand === null || input.brand === '') {
      brandId = null;
    } else if (input.brandId) {
      brandId = await resolveBrandId(input.brandId, { allowAutoCreate: false });
      if (!brandId) {
        throw new ApiError(400, 'Referenced brand was not found', { code: 'INVALID_BRAND' });
      }
    } else {
      brandId = await resolveBrandId(input.brand, { allowAutoCreate: true });
    }
  }

  if (Array.isArray(input.images)) {
    for (const img of input.images) {
      const imgUrl = typeof img === 'string' ? img : img?.url;
      if (!isValidImageRef(imgUrl)) {
        throw new ApiError(422, 'Product images must be valid URLs or /uploads paths', {
          code: 'INVALID_IMAGE_URL',
        });
      }
    }
  }

  const normalizedImages = Array.isArray(input.images)
    ? normalizeProductImageEntries(input.images, existing.images)
    : null;
  const removedImages = normalizedImages
    ? collectRemovedProductImages(existing.images, normalizedImages)
    : [];

  let cleanupTaskIds = [];
  const updated = await prisma.$transaction(async (tx) => {
    let nextSlug;
    if (input.slug) nextSlug = slugify(input.slug);

    if (normalizedImages) {
      await tx.productImage.deleteMany({ where: { productId: id } });
      if (normalizedImages.length > 0) {
        await tx.productImage.createMany({
          data: normalizedImages.map((img) => ({
            productId: id,
            url: img.url,
            publicId: img.publicId,
            storageProvider: img.storageProvider,
            format: img.format,
            altText: img.altText,
            colorTag: img.colorTag,
            isPrimary: img.isPrimary,
            sortOrder: img.sortOrder,
          })),
        });
      }

      if (removedImages.length > 0) {
        cleanupTaskIds = await enqueueMediaCleanupTasks(tx, removedImages, {
          entityType: 'Product',
          entityId: id,
        });
      }
    }

    let nextAggregateStock;
    if (Array.isArray(input.variants)) {
      for (const v of input.variants) {
        if (v.id) {
          await tx.productVariant.updateMany({
            where: { id: v.id, productId: id },
            data: {
              ...(v.size !== undefined ? { size: v.size } : {}),
              ...(v.color !== undefined ? { color: v.color } : {}),
              ...(v.sku !== undefined ? { sku: v.sku.trim() } : {}),
              ...(v.stock !== undefined ? { stock: Number(v.stock) } : {}),
              ...(v.price !== undefined ? { priceOverride: v.price !== null ? Number(v.price) : null } : {}),
            },
          });
        } else {
          await tx.productVariant.create({
            data: {
              productId: id,
              size: v.size || 'Free Size',
              color: v.color || 'Default',
              sku: v.sku.trim(),
              stock: Number(v.stock) || 0,
              priceOverride: v.price !== undefined && v.price !== null ? Number(v.price) : null,
            },
          });
        }
      }
      const agg = await tx.productVariant.aggregate({
        where: { productId: id },
        _sum: { stock: true },
      });
      nextAggregateStock = agg._sum.stock ?? 0;
    }

    const product = await tx.product.update({
      where: { id },
      data: {
        ...(categoryId !== undefined ? { categoryId } : {}),
        ...(brandId !== undefined ? { brandId } : {}),
        ...(input.name !== undefined ? { name: input.name.trim() } : {}),
        ...(nextSlug ? { slug: nextSlug } : {}),
        ...(input.sku !== undefined ? { sku: input.sku.trim() } : {}),
        ...(input.targetGender !== undefined ? { targetGender: input.targetGender } : {}),
        ...(input.description !== undefined ? { description: input.description } : {}),
        ...(input.fabric !== undefined ? { fabric: input.fabric } : {}),
        ...(input.fit !== undefined ? { fit: input.fit } : {}),
        ...(input.price !== undefined ? { price: Number(input.price) } : {}),
        ...(input.compareAtPrice !== undefined
          ? { compareAtPrice: input.compareAtPrice !== null ? Number(input.compareAtPrice) : null }
          : {}),
        ...(input.costPrice !== undefined
          ? { costPrice: input.costPrice !== null ? Number(input.costPrice) : null }
          : {}),
        ...(input.taxPercent !== undefined ? { taxPercent: Number(input.taxPercent) } : {}),
        ...(nextAggregateStock !== undefined
          ? { stock: nextAggregateStock }
          : input.stock !== undefined
          ? { stock: Number(input.stock) }
          : {}),
        ...(input.lowStockThreshold !== undefined
          ? { lowStockThreshold: Number(input.lowStockThreshold) }
          : {}),
        ...(input.status !== undefined ? { status: input.status } : {}),
        ...(input.badge !== undefined ? { badge: input.badge } : {}),
        ...(input.tags !== undefined ? { tags: input.tags } : {}),
        ...(input.featured !== undefined ? { featured: Boolean(input.featured) } : {}),
        ...(input.flashSale !== undefined ? { flashSale: Boolean(input.flashSale) } : {}),
        ...(input.onSale !== undefined ? { onSale: Boolean(input.onSale) } : {}),
        ...(input.offerCategory !== undefined ? { offerCategory: input.offerCategory } : {}),
        ...(input.weight !== undefined ? { weight: input.weight } : {}),
        ...(input.dimensions !== undefined ? { dimensions: input.dimensions } : {}),
        ...(input.deliveryDays !== undefined ? { deliveryDays: input.deliveryDays } : {}),
        ...(input.freeShipping !== undefined ? { freeShipping: Boolean(input.freeShipping) } : {}),
      },
      include: PRODUCT_INCLUDE,
    });

    await recordAuditLog(
      {
        actorUserId: actorUser?.id || null,
        action: 'PRODUCT_UPDATED',
        entityType: 'Product',
        entityId: product.id,
        summary: `Updated product "${product.name}"`,
      },
      tx
    );

    if (existing.status !== 'Published' && product.status === 'Published') {
      await notifyUsersByRole(
        ROLES.CUSTOMER,
        {
          title: `New Arrival: ${product.name}`,
          message: `${product.name} (₹${Number(product.price)}) is now live in ${product.category?.name || 'our boutique'}.`,
          type: 'campaign',
        },
        tx
      );
    }

    return product;
  });

  if (cleanupTaskIds.length > 0) {
    try {
      await processMediaCleanupTasks(cleanupTaskIds);
    } catch {
      // Pending cleanup tasks remain persisted in media_cleanup_tasks for retry
    }
  }

  return formatProduct(updated);
};

export const deleteOrArchiveProduct = async (id, actorUser) => {
  const existing = await prisma.product.findUnique({
    where: { id },
    include: {
      images: true,
      _count: { select: { orderItems: true } },
    },
  });

  if (!existing) {
    throw new ApiError(404, 'Product not found', { code: 'PRODUCT_NOT_FOUND' });
  }

  if (existing._count.orderItems > 0) {
    const archived = await prisma.product.update({
      where: { id },
      data: { status: 'Archived' },
    });

    await recordAuditLog({
      actorUserId: actorUser?.id || null,
      action: 'PRODUCT_ARCHIVED',
      entityType: 'Product',
      entityId: id,
      summary: `Archived product "${existing.name}" (referenced by historical orders)`,
    });

    return { archived: true, deleted: false, product: archived };
  }

  let cleanupTaskIds = [];
  await prisma.$transaction(async (tx) => {
    if (existing.images.length > 0) {
      cleanupTaskIds = await enqueueMediaCleanupTasks(tx, existing.images, {
        entityType: 'Product',
        entityId: id,
      });
    }

    await tx.product.delete({ where: { id } });

    await recordAuditLog(
      {
        actorUserId: actorUser?.id || null,
        action: 'PRODUCT_DELETED',
        entityType: 'Product',
        entityId: id,
        summary: `Deleted product "${existing.name}"`,
      },
      tx
    );
  });

  let mediaCleanup = null;
  if (cleanupTaskIds.length > 0) {
    try {
      mediaCleanup = await processMediaCleanupTasks(cleanupTaskIds);
    } catch {
      mediaCleanup = { processed: 0, completed: 0, skippedShared: 0, failed: cleanupTaskIds.length };
    }
  }

  return { archived: false, deleted: true, ...(mediaCleanup ? { mediaCleanup } : {}) };
};
