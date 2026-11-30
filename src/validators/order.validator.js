import { z } from 'zod';
import { ORDER_STATUSES, PAYMENT_STATUSES } from '../utils/constants.js';

const orderItemInputSchema = z.object({
  productId: z.string().trim().min(1),
  variantId: z.string().trim().min(1).nullable().optional(),
  size: z.string().trim().max(30).optional(),
  color: z.string().trim().max(60).optional(),
  quantity: z.coerce.number().int().positive(),
});

export const createOrderSchema = {
  body: z.object({
    addressId: z.string().trim().min(1).optional(),
    shippingAddress: z
      .object({
        fullName: z.string().trim().min(2).max(120).optional(),
        recipientName: z.string().trim().min(2).max(120).optional(),
        phone: z.string().trim().min(7).max(20).optional(),
        house: z.string().trim().max(200).optional(),
        line1: z.string().trim().min(2).max(255).optional(),
        street: z.string().trim().min(2).max(255).optional(),
        line2: z.string().trim().max(200).optional(),
        landmark: z.string().trim().max(150).optional(),
        city: z.string().trim().min(2).max(100),
        state: z.string().trim().min(2).max(100),
        postalCode: z.string().trim().min(3).max(20).optional(),
        pincode: z.string().trim().min(3).max(20).optional(),
        country: z.string().trim().min(2).max(100).default('India'),
      })
      .optional(),
    items: z.array(orderItemInputSchema).optional(),
    paymentMethod: z.string().trim().min(1).max(60).default('Razorpay'),
    couponCode: z.string().trim().max(40).optional(),
    affiliateCode: z.string().trim().max(60).optional(),
    walletAmount: z.coerce.number().nonnegative().optional(),
    idempotencyKey: z.string().trim().max(120).optional(),
    courierPartner: z.string().trim().max(80).optional(),
    notes: z.string().trim().max(500).optional(),
  }),
};

export const updateOrderStatusSchema = {
  params: z.object({
    id: z.string().trim().min(1),
  }),
  body: z.object({
    status: z.enum(ORDER_STATUSES).optional(),
    paymentStatus: z
      .enum([...PAYMENT_STATUSES, 'Pending_COD', 'Pending_Verification', 'Refund_Processed'])
      .optional(),
    trackingNumber: z.string().trim().max(120).optional(),
    courierPartner: z.string().trim().max(80).optional(),
    note: z.string().trim().max(500).optional(),
  }),
};

export const cancelOrderSchema = {
  params: z.object({
    id: z.string().trim().min(1),
  }),
  body: z.object({
    reason: z.string().trim().max(500).optional(),
  }),
};
