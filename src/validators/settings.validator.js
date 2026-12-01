import { z } from 'zod';

const nullableTrimmed = (max) =>
  z.preprocess(
    (v) => {
      if (v === undefined) return undefined;
      if (v === null) return null;
      const s = String(v).trim();
      return s === '' ? null : s;
    },
    z.string().max(max).nullable().optional()
  );

const nullableEmail = z.preprocess(
  (v) => {
    if (v === undefined) return undefined;
    if (v === null) return null;
    const s = String(v).trim();
    return s === '' ? null : s;
  },
  z.string().email().max(255).nullable().optional()
);

const isSafeHref = (val = '') => {
  const s = String(val).trim();
  if (!s) return true;
  if (s.startsWith('/') || s.startsWith('#')) return true;
  try {
    const parsed = new URL(s);
    return ['http:', 'https:'].includes(parsed.protocol);
  } catch {
    return false;
  }
};

const safeHrefNullable = (max = 255) =>
  z.preprocess(
    (v) => {
      if (v === undefined) return undefined;
      if (v === null) return null;
      const s = String(v).trim();
      return s === '' ? null : s;
    },
    z
      .string()
      .max(max)
      .refine((v) => isSafeHref(v), 'URL must start with https://, http://, /, or #')
      .nullable()
      .optional()
  );

const socialEntrySchema = z.object({
  id: z.string().trim().max(80).optional(),
  platform: z.string().trim().min(1).max(40),
  label: z.string().trim().max(80).optional(),
  url: z
    .string()
    .trim()
    .min(1)
    .max(255)
    .refine(
      (v) => isSafeHref(v) || /^[+\d\s-]{7,25}$/.test(v),
      'Social value must be a valid https:// URL or phone number'
    ),
  enabled: z.boolean().optional().default(true),
});

const usefulLinkSchema = z.object({
  id: z.string().trim().max(80).optional(),
  label: z.string().trim().min(1).max(80),
  url: z
    .string()
    .trim()
    .min(1)
    .max(255)
    .refine((v) => isSafeHref(v), 'Link URL must start with https://, http://, /, or #'),
  enabled: z.boolean().optional().default(true),
});

export const updateStoreSettingsSchema = {
  body: z.object({
    storeName: z.string().trim().min(2).max(120).optional(),
    websiteName: nullableTrimmed(120),
    storeTagline: nullableTrimmed(200),
    businessDescription: nullableTrimmed(2000),
    storeUrl: safeHrefNullable(255),
    logoUrl: safeHrefNullable(500),
    faviconUrl: safeHrefNullable(500),
    officialEmail: nullableEmail,
    supportEmail: nullableEmail,
    supportPhone: nullableTrimmed(30),
    alternatePhone: nullableTrimmed(30),
    whatsappNumber: nullableTrimmed(30),
    supportHours: nullableTrimmed(120),
    supportInfo: nullableTrimmed(1000),
    country: nullableTrimmed(80),
    state: nullableTrimmed(80),
    city: nullableTrimmed(80),
    postalCode: nullableTrimmed(20),
    address: nullableTrimmed(500),
    currency: z.string().trim().min(2).max(20).optional(),
    timezone: z.string().trim().max(80).optional(),
    gstin: nullableTrimmed(30),
    pan: nullableTrimmed(20),
    returnWindow: nullableTrimmed(80),
    freeShippingThreshold: z.coerce.number().nonnegative().optional(),
    storeStatus: z.enum(['Online', 'Maintenance', 'Offline']).optional(),
    maintenanceMode: z.boolean().optional(),
    announcementText: nullableTrimmed(255),
    maintenanceMessage: nullableTrimmed(255),
    footerDescription: nullableTrimmed(1000),
    copyrightText: nullableTrimmed(255),
    usefulLinks: z.array(usefulLinkSchema).max(20).optional(),
    socials: z.union([z.array(socialEntrySchema).max(20), z.record(z.string())]).optional(),
    emailPreferences: z
      .object({
        welcomeEmail: z.boolean().optional(),
        orderConfirmation: z.boolean().optional(),
        paymentConfirmation: z.boolean().optional(),
        orderCancellation: z.boolean().optional(),
        returnRefund: z.boolean().optional(),
      })
      .optional(),
  }),
};

const estimatedDaysUnion = z.union([
  z.string().trim().min(1).max(60),
  z.coerce.number().int().positive(),
]);

export const updatePaymentSettingsSchema = {
  body: z.object({
    upiEnabled: z.boolean().optional(),
    upiVpa: z.string().trim().max(120).optional(),
    razorpayEnabled: z.boolean().optional(),
    razorpayKeyId: z.string().trim().max(120).optional(),
    razorpayTestMode: z.boolean().optional(),
    stripeEnabled: z.boolean().optional(),
    stripePublishableKey: z.string().trim().max(120).optional(),
    codEnabled: z.boolean().optional(),
    codExtraFee: z.coerce.number().nonnegative().optional(),
    codMinOrder: z.coerce.number().nonnegative().optional(),
    codMaxOrder: z.coerce.number().nonnegative().optional(),
    codMaxAmount: z.coerce.number().nonnegative().optional(),
    razorpay: z
      .object({
        enabled: z.boolean().optional(),
        mode: z.enum(['test', 'live']).optional(),
        keyId: z.string().trim().max(120).optional(),
        keySecret: z.string().trim().max(255).optional(),
      })
      .optional(),
    stripe: z
      .object({
        enabled: z.boolean().optional(),
        mode: z.enum(['test', 'live']).optional(),
        publicKey: z.string().trim().max(120).optional(),
      })
      .optional(),
    cod: z
      .object({
        enabled: z.boolean().optional(),
        minOrderAmount: z.coerce.number().nonnegative().optional(),
        maxOrderAmount: z.coerce.number().nonnegative().optional(),
        extraFee: z.coerce.number().nonnegative().optional(),
      })
      .optional(),
    upiDirect: z
      .object({
        enabled: z.boolean().optional(),
        vpa: z.string().trim().max(120).optional(),
      })
      .optional(),
  }),
};

const courierToggleSchema = z.object({
  id: z.string().trim().optional(),
  code: z.string().trim().max(40).optional(),
  name: z.string().trim().max(100).optional(),
  serviceType: z.string().trim().max(120).optional(),
  isActive: z.boolean().optional(),
  active: z.boolean().optional(),
});

export const updateShippingSettingsSchema = {
  body: z.object({
    freeShippingThreshold: z.coerce.number().nonnegative().optional(),
    standardRate: z.coerce.number().nonnegative().optional(),
    flatShippingFee: z.coerce.number().nonnegative().optional(),
    defaultShippingCharge: z.coerce.number().nonnegative().optional(),
    expressRate: z.coerce.number().nonnegative().optional(),
    expressShippingCharge: z.coerce.number().nonnegative().optional(),
    estimatedDays: estimatedDaysUnion.optional(),
    estimatedDeliveryDays: estimatedDaysUnion.optional(),
    serviceablePincodes: z.array(z.string().trim()).optional(),
    couriers: z.array(courierToggleSchema).optional(),
    partners: z.array(courierToggleSchema).optional(),
  }),
};

export const upsertCourierSchema = {
  body: z.object({
    name: z.string().trim().min(2).max(100),
    code: z.string().trim().min(2).max(40),
    serviceType: z.string().trim().max(120).optional(),
    trackingBaseUrl: z.string().trim().max(255).nullable().optional(),
    isActive: z.boolean().optional(),
  }),
};

export const updateCloudinarySettingsSchema = {
  body: z.object({
    cloudName: z.string().trim().max(120).optional(),
    apiKey: z.string().trim().max(120).optional(),
    apiSecret: z.string().trim().max(255).optional().or(z.literal('')),
    folder: z.string().trim().max(120).optional(),
    enabled: z.boolean().optional(),
  }),
};

export const testCloudinaryConnectionSchema = {
  body: z
    .object({
      cloudName: z.string().trim().max(120).optional(),
      apiKey: z.string().trim().max(120).optional(),
      apiSecret: z.string().trim().max(255).optional().or(z.literal('')),
    })
    .optional()
    .default({}),
};
