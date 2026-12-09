import { z } from 'zod';

export const adjustInventorySchema = {
  body: z.object({
    productId: z.string().trim().min(1).optional(),
    variantId: z.string().trim().min(1).nullable().optional(),
    quantityDelta: z.coerce.number().int().refine((n) => n !== 0, 'quantityDelta cannot be 0'),
    movementType: z
      .enum(['Restock', 'Manual_Adjustment'])
      .optional()
      .default('Manual_Adjustment'),
    reference: z.string().trim().max(120).optional(),
    note: z.string().trim().max(500).optional(),
  }),
};

export const addCartItemSchema = {
  body: z.object({
    productId: z.string().trim().min(1),
    variantId: z.string().trim().min(1).nullable().optional(),
    size: z.string().trim().max(30).optional(),
    color: z.string().trim().max(60).optional(),
    quantity: z.coerce.number().int().positive().max(99).default(1),
  }),
};

export const updateCartItemSchema = {
  params: z.object({ itemId: z.string().trim().min(1) }),
  body: z.object({
    quantity: z.coerce.number().int().min(0).max(99),
  }),
};

export const applyCartCouponSchema = {
  body: z.object({
    code: z.string().trim().max(40).nullable().optional(),
  }),
};

export const addWishlistItemSchema = {
  body: z.object({
    productId: z.string().trim().min(1),
  }),
};

export const addSavedPaymentMethodSchema = {
  body: z.object({
    type: z.enum(['UPI', 'Card']),
    providerOrBank: z.string().trim().min(2).max(100),
    upiHandle: z.string().trim().max(120).optional(),
    cardLast4: z.string().trim().length(4).regex(/^\d{4}$/).optional(),
    cardNetwork: z.string().trim().max(30).optional(),
    cardExpiry: z.string().trim().max(7).optional(),
    gatewayToken: z.string().trim().max(255).optional(),
    isDefault: z.boolean().optional().default(false),
  }),
};

export const createReturnSchema = {
  body: z.object({
    orderId: z.string().trim().min(1),
    orderItemId: z.string().trim().min(1).optional(),
    requestType: z.enum(['Return', 'Exchange']).default('Return'),
    quantity: z.coerce.number().int().positive().optional(),
    itemSummary: z.string().trim().max(255).optional(),
    reason: z.string().trim().min(3).max(1000),
  }),
};

export const updateReturnStatusSchema = {
  params: z.object({ id: z.string().trim().min(1) }),
  body: z.object({
    status: z.enum(['Requested', 'Approved', 'In Transit', 'In_Transit', 'Completed', 'Rejected']),
    courier: z.string().trim().max(100).optional(),
    pickupAwb: z.string().trim().max(80).optional(),
    initiateRefund: z.boolean().optional(),
  }),
};

export const razorpayOrderSchema = {
  body: z.object({
    orderId: z.string().trim().min(1),
  }),
};

export const razorpayVerifySchema = {
  body: z.object({
    orderId: z.string().trim().min(1),
    razorpayOrderId: z.string().trim().min(1),
    razorpayPaymentId: z.string().trim().min(1),
    razorpaySignature: z.string().trim().min(1),
  }),
};

export const submitUpiReferenceSchema = {
  params: z.object({ orderId: z.string().trim().min(1) }),
  body: z.object({
    referenceNumber: z
      .string()
      .trim()
      .min(8, 'UPI UTR / Transaction Reference must be at least 8 characters')
      .max(40, 'UPI UTR / Transaction Reference cannot exceed 40 characters')
      .regex(/^[A-Za-z0-9-]+$/, 'UPI reference must contain only letters, numbers, or hyphens'),
    upiApp: z.string().trim().max(40).optional(),
    note: z.string().trim().max(255).optional(),
  }),
};

export const verifyUpiPaymentSchema = {
  params: z.object({ orderId: z.string().trim().min(1) }),
  body: z.object({
    verifiedReference: z
      .string()
      .trim()
      .min(8, 'Verified UTR reference must be at least 8 characters')
      .max(40)
      .regex(/^[A-Za-z0-9-]+$/, 'UPI reference must contain only letters, numbers, or hyphens')
      .optional(),
    note: z.string().trim().max(255).optional(),
  }),
};

export const rejectUpiPaymentSchema = {
  params: z.object({ orderId: z.string().trim().min(1) }),
  body: z.object({
    reason: z.string().trim().min(3, 'Rejection reason is required').max(255),
  }),
};

export const createRefundSchema = {
  params: z.object({ orderId: z.string().trim().min(1) }),
  body: z.object({
    amount: z.coerce.number().positive().optional(),
    reason: z.string().trim().max(255).optional(),
    channel: z.string().trim().max(80).optional(),
  }),
};

export const createReviewSchema = {
  body: z.object({
    productId: z.string().trim().min(1),
    rating: z.coerce.number().int().min(1).max(5),
    title: z.string().trim().max(200).optional(),
    comment: z.string().trim().min(3).max(2000),
  }),
};

export const moderateReviewSchema = {
  params: z.object({ id: z.string().trim().min(1) }),
  body: z.object({
    status: z.enum(['Pending', 'Approved', 'Rejected']),
  }),
};

export const createCampaignSchema = {
  body: z.object({
    name: z.string().trim().min(2).max(150),
    description: z.string().trim().max(2000).optional(),
    bannerUrl: z.string().trim().nullable().optional(),
    banner: z.string().trim().nullable().optional(),
    bannerPublicId: z.string().trim().max(255).nullable().optional(),
    bannerStorageProvider: z.enum(['cloudinary', 'local', 'external']).nullable().optional(),
    runTimeLabel: z.string().trim().max(120).optional(),
    runTime: z.string().trim().max(120).optional(),
    startsAt: z.coerce.date().optional(),
    endsAt: z.coerce.date().optional(),
    productsCount: z.coerce.number().int().nonnegative().optional(),
    status: z.enum(['Active', 'Scheduled', 'Completed', 'Paused']).optional(),
  }),
};

export const updateCampaignSchema = {
  params: z.object({ id: z.string().trim().min(1) }),
  body: createCampaignSchema.body.partial(),
};

export const campaignIdParamSchema = {
  params: z.object({ id: z.string().trim().min(1) }),
};

export const createFlashSaleSchema = {
  body: z.object({
    title: z.string().trim().min(2).max(150),
    description: z.string().trim().max(1000).optional(),
    campaignId: z.string().trim().min(1).optional(),
    startsAt: z.coerce.date(),
    endsAt: z.coerce.date(),
    isActive: z.boolean().optional().default(true),
  }),
};

export const updateFlashSaleSchema = {
  params: z.object({ id: z.string().trim().min(1) }),
  body: z.object({
    title: z.string().trim().min(2).max(150).optional(),
    description: z.string().trim().max(1000).optional(),
    campaignId: z.string().trim().min(1).nullable().optional(),
    startsAt: z.coerce.date().optional(),
    endsAt: z.coerce.date().optional(),
    isActive: z.boolean().optional(),
  }),
};

export const flashSaleIdParamSchema = {
  params: z.object({ id: z.string().trim().min(1) }),
};

export const addFlashSaleItemSchema = {
  params: z.object({ id: z.string().trim().min(1) }),
  body: z.object({
    productId: z.string().trim().min(1),
    salePrice: z.coerce.number().positive().nullable().optional(),
    stockCap: z.coerce.number().int().positive().nullable().optional(),
  }),
};

export const flashSaleItemParamSchema = {
  params: z.object({
    id: z.string().trim().min(1),
    productId: z.string().trim().min(1),
  }),
};

export const createAffiliateSchema = {
  body: z.object({
    name: z.string().trim().min(2).max(120),
    partnerCode: z.string().trim().max(60).optional(),
    email: z.string().trim().email().optional(),
    category: z.string().trim().max(100).optional(),
    commissionRate: z.coerce.number().min(0).max(100).default(10),
  }),
};

export const updateAffiliateSchema = {
  params: z.object({ id: z.string().trim().min(1) }),
  body: z.object({
    name: z.string().trim().min(2).max(120).optional(),
    category: z.string().trim().max(100).optional(),
    commissionRate: z.coerce.number().min(0).max(100).optional(),
    status: z.enum(['Active', 'Inactive', 'Suspended']).optional(),
  }),
};

export const createPayoutSchema = {
  params: z.object({ id: z.string().trim().min(1) }),
  body: z.object({
    amount: z.coerce.number().positive(),
    referenceCode: z.string().trim().max(80).optional(),
    status: z.enum(['Pending', 'Processed']).optional().default('Processed'),
  }),
};

export const generateReportSchema = {
  body: z.object({
    reportType: z.enum([
      'sales_summary',
      'gst_tax',
      'inventory_valuation',
      'customer_ltv',
      'shipping_logistics',
      'returns_refunds',
    ]),
    format: z.enum(['csv', 'excel']).default('csv'),
    dateRange: z.enum(['all_time', 'current_month', 'last_30_days']).default('all_time'),
  }),
};

export const contactSupportSchema = {
  body: z.object({
    name: z.string().trim().min(2).max(120).optional(),
    email: z.string().trim().email().optional(),
    subject: z.string().trim().min(2).max(200).optional(),
    message: z.string().trim().min(3).max(2000),
    orderId: z.string().trim().min(1).optional(),
    priority: z.enum(['Low', 'Medium', 'High', 'Urgent']).optional(),
  }),
};

export const newsletterSchema = {
  body: z.object({
    email: z.string().trim().email('Valid email address is required'),
  }),
};

export const updateTicketSchema = {
  params: z.object({ id: z.string().trim().min(1) }),
  body: z.object({
    status: z.enum(['Open', 'In_Progress', 'Resolved', 'Closed']).optional(),
    priority: z.enum(['Low', 'Medium', 'High', 'Urgent']).optional(),
  }),
};

export const ticketMessageSchema = {
  params: z.object({ id: z.string().trim().min(1) }),
  body: z.object({
    message: z.string().trim().min(1).max(2000),
  }),
};
