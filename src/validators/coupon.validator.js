import { z } from 'zod';

export const createCouponSchema = {
  body: z.object({
    code: z.string().trim().min(3).max(40).toUpperCase(),
    discountType: z.enum(['percentage', 'fixed', 'flat', 'free_shipping']),
    discountValue: z.coerce.number().nonnegative(),
    minOrderAmount: z.coerce.number().nonnegative().default(0),
    maxDiscountAmount: z.coerce.number().nonnegative().optional(),
    maxDiscount: z.coerce.number().nonnegative().optional(),
    usageLimit: z.coerce.number().int().positive().optional(),
    perUserLimit: z.coerce.number().int().positive().optional(),
    startsAt: z.coerce.date().optional(),
    expiresAt: z.coerce.date().optional(),
    expiryDate: z.coerce.date().optional(),
    isActive: z.boolean().default(true),
    description: z.string().trim().max(500).optional(),
  }),
};

export const couponIdParamSchema = {
  params: z.object({
    id: z.string().trim().min(1),
  }),
};

export const updateCouponSchema = {
  params: z.object({
    id: z.string().trim().min(1),
  }),
  body: z.object({
    discountType: z.enum(['percentage', 'fixed', 'flat', 'free_shipping']).optional(),
    discountValue: z.coerce.number().nonnegative().optional(),
    minOrderAmount: z.coerce.number().nonnegative().optional(),
    maxDiscount: z.coerce.number().nonnegative().nullable().optional(),
    usageLimit: z.coerce.number().int().positive().nullable().optional(),
    perUserLimit: z.coerce.number().int().positive().optional(),
    expiryDate: z.coerce.date().nullable().optional(),
    status: z.enum(['Active', 'Inactive', 'Expired']).optional(),
    description: z.string().trim().max(500).optional(),
  }),
};

export const validateCouponSchema = {
  body: z.object({
    code: z.string().trim().min(1).max(40),
    cartTotal: z.coerce.number().nonnegative(),
  }),
};
