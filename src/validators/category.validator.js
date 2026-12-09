import { z } from 'zod';

export const createCategorySchema = {
  body: z.object({
    name: z.string().trim().min(2).max(120),
    slug: z.string().trim().min(2).max(140).optional(),
    description: z.string().trim().max(1000).optional(),
    parentId: z.string().trim().nullable().optional(),
    imageUrl: z.string().trim().min(1).nullable().optional(),
    image: z.string().trim().min(1).nullable().optional(),
    imagePublicId: z.string().trim().max(255).nullable().optional(),
    imageStorageProvider: z.enum(['cloudinary', 'local', 'external']).nullable().optional(),
    isActive: z.boolean().optional().default(true),
    sortOrder: z.coerce.number().int().nonnegative().optional(),
  }),
};

export const updateCategorySchema = {
  params: z.object({
    id: z.string().trim().min(1),
  }),
  body: createCategorySchema.body.partial(),
};

export const createBrandSchema = {
  body: z.object({
    name: z.string().trim().min(2).max(100),
    slug: z.string().trim().min(2).max(120).optional(),
    logoUrl: z.string().trim().min(1).nullable().optional(),
    logo: z.string().trim().min(1).nullable().optional(),
    logoPublicId: z.string().trim().max(255).nullable().optional(),
    logoStorageProvider: z.enum(['cloudinary', 'local', 'external']).nullable().optional(),
    description: z.string().trim().max(1000).optional(),
    verified: z.boolean().optional().default(true),
  }),
};

export const updateBrandSchema = {
  params: z.object({ id: z.string().trim().min(1) }),
  body: createBrandSchema.body.partial(),
};

export const createCollectionSchema = {
  body: z.object({
    title: z.string().trim().min(2).max(150),
    slug: z.string().trim().min(2).max(160).optional(),
    badge: z.string().trim().max(60).optional(),
    bannerUrl: z.string().trim().min(1).nullable().optional(),
    banner: z.string().trim().min(1).nullable().optional(),
    bannerPublicId: z.string().trim().max(255).nullable().optional(),
    bannerStorageProvider: z.enum(['cloudinary', 'local', 'external']).nullable().optional(),
    description: z.string().trim().max(1000).optional(),
    isActive: z.boolean().optional().default(true),
  }),
};

export const updateCollectionSchema = {
  params: z.object({ id: z.string().trim().min(1) }),
  body: createCollectionSchema.body.partial(),
};

export const collectionIdParamSchema = {
  params: z.object({ id: z.string().trim().min(1) }),
};

export const collectionProductsSchema = {
  params: z.object({ id: z.string().trim().min(1) }),
  body: z.object({
    productIds: z.array(z.string().trim().min(1)).min(1),
  }),
};

export const collectionProductParamSchema = {
  params: z.object({
    id: z.string().trim().min(1),
    productId: z.string().trim().min(1),
  }),
};
