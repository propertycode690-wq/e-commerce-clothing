import { prisma } from '../config/database.js';
import { ApiError } from '../utils/ApiError.js';
import { recordAuditLog } from './audit.service.js';
import { getEmailConfigStatus } from './email.service.js';
import { formatCloudinaryPublicStatus } from './cloudinary.service.js';

const DEFAULT_USEFUL_LINKS = [
  { id: 'lnk-shop', label: 'Shop All', url: '/products', enabled: true },
  { id: 'lnk-orders', label: 'My Account & Orders', url: '/customer', enabled: true },
  { id: 'lnk-returns', label: 'Returns & Exchanges', url: '/returns', enabled: true },
  { id: 'lnk-faq', label: 'Care & FAQ', url: '#faq', enabled: true },
];

const DEFAULT_EMAIL_PREFS = {
  welcomeEmail: true,
  orderConfirmation: true,
  paymentConfirmation: true,
  orderCancellation: true,
  returnRefund: true,
};

const normalizeSocialsList = (raw) => {
  if (Array.isArray(raw)) {
    return raw
      .filter((item) => item && item.platform && item.url)
      .map((item, idx) => ({
        id: item.id || `soc-${idx + 1}`,
        platform: String(item.platform).trim(),
        label: item.label ? String(item.label).trim() : String(item.platform).trim(),
        url: String(item.url).trim(),
        enabled: item.enabled !== undefined ? Boolean(item.enabled) : true,
      }));
  }
  if (raw && typeof raw === 'object') {
    return Object.entries(raw)
      .filter(([, url]) => String(url || '').trim().length > 0)
      .map(([platform, url], idx) => ({
        id: `soc-${platform}-${idx}`,
        platform,
        label: platform.charAt(0).toUpperCase() + platform.slice(1),
        url: String(url).trim(),
        enabled: true,
      }));
  }
  return [];
};

const normalizeUsefulLinks = (raw) => {
  if (!Array.isArray(raw)) return DEFAULT_USEFUL_LINKS;
  return raw
    .filter((l) => l && l.label && l.url)
    .map((l, idx) => ({
      id: l.id || `lnk-${idx + 1}`,
      label: String(l.label).trim(),
      url: String(l.url).trim(),
      enabled: l.enabled !== undefined ? Boolean(l.enabled) : true,
    }));
};

const normalizeEmailPreferences = (raw) => ({
  ...DEFAULT_EMAIL_PREFS,
  ...(raw && typeof raw === 'object' ? raw : {}),
});

const getOrCreateStoreSettings = async () => {
  let row = await prisma.storeSettings.findFirst();
  if (!row) {
    row = await prisma.storeSettings.create({
      data: {
        storeName: 'La Primorà',
        websiteName: 'La Primorà',
        storeTagline: 'Style That Speaks Louder',
        storeUrl: 'https://laprimora.in',
        officialEmail: 'laprimoraclothing@gmail.com',
        supportEmail: 'laprimoraclothing@gmail.com',
        country: 'India',
        currency: 'INR',
        timezone: 'Asia/Kolkata',
        returnWindow: '7 Days Instant Exchange',
        freeShippingThreshold: 999.0,
        storeStatus: 'Online',
        socials: [],
        usefulLinks: DEFAULT_USEFUL_LINKS,
        emailPreferences: DEFAULT_EMAIL_PREFS,
      },
    });
  }
  return row;
};

const getOrCreatePaymentSettings = async () => {
  let row = await prisma.paymentSettings.findFirst();
  if (!row) {
    row = await prisma.paymentSettings.create({
      data: {
        upiEnabled: true,
        upiVpa: 'primeservices@idbi',
        razorpayEnabled: true,
        razorpayTestMode: true,
        stripeEnabled: false,
        codEnabled: true,
        codExtraFee: 0,
        codMinOrder: 0,
        codMaxOrder: 10000,
      },
    });
  }
  return row;
};

const getOrCreateShippingSettings = async () => {
  let row = await prisma.shippingSettings.findFirst();
  if (!row) {
    row = await prisma.shippingSettings.create({
      data: {
        freeShippingThreshold: 999.0,
        standardRate: 50.0,
        expressRate: 120.0,
        estimatedDays: '2 - 4 Business Days',
      },
    });
  }
  return row;
};

export const getPublicSettings = async () => {
  const [store, payment, shipping] = await Promise.all([
    getOrCreateStoreSettings(),
    getOrCreatePaymentSettings(),
    getOrCreateShippingSettings(),
  ]);

  const allSocials = normalizeSocialsList(store.socials);
  const allLinks = normalizeUsefulLinks(store.usefulLinks);

  return {
    storeName: store.storeName,
    websiteName: store.websiteName || store.storeName,
    storeTagline: store.storeTagline,
    businessDescription: store.businessDescription || null,
    storeUrl: store.storeUrl || 'https://laprimora.in',
    logoUrl: store.logoUrl || null,
    faviconUrl: store.faviconUrl || null,
    officialEmail: store.officialEmail || 'laprimoraclothing@gmail.com',
    supportEmail: store.supportEmail || store.officialEmail || 'laprimoraclothing@gmail.com',
    supportPhone: store.supportPhone || null,
    alternatePhone: store.alternatePhone || null,
    whatsappNumber: store.whatsappNumber || null,
    supportHours: store.supportHours || null,
    supportInfo: store.supportInfo || null,
    country: store.country || 'India',
    state: store.state || null,
    city: store.city || null,
    postalCode: store.postalCode || null,
    address: store.address || null,
    currency: store.currency,
    timezone: store.timezone,
    returnWindow: store.returnWindow,
    freeShippingThreshold: Number(shipping.freeShippingThreshold),
    standardShippingRate: Number(shipping.standardRate),
    expressShippingRate: Number(shipping.expressRate),
    estimatedDeliveryDays: shipping.estimatedDays,
    storeStatus: store.storeStatus,
    announcementText: store.announcementText || null,
    maintenanceMessage: store.maintenanceMessage || null,
    footerDescription: store.footerDescription || null,
    copyrightText: store.copyrightText || null,
    usefulLinks: allLinks.filter((l) => l.enabled !== false),
    socials: allSocials.filter((s) => s.enabled !== false),
    paymentMethods: {
      upiEnabled: payment.upiEnabled,
      upiVpa: payment.upiVpa || 'primeservices@idbi',
      upiBankName: 'IDBI Bank',
      upiMerchantName: 'PRIME SERVICES',
      upiQrImage: '/images/upi-idbi-qr.png',
      razorpayEnabled: payment.razorpayEnabled,
      razorpayKeyId: payment.razorpayKeyId || null,
      razorpayConfigured: Boolean(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET),
      codEnabled: payment.codEnabled,
      codMaxOrder: Number(payment.codMaxOrder),
      codMinOrder: Number(payment.codMinOrder),
      codExtraFee: Number(payment.codExtraFee),
    },
  };
};

const formatAdminStoreSettings = (s) => {
  const {
    cloudinaryEnabled: _ce,
    cloudinaryCloudName: _ccn,
    cloudinaryApiKey: _cak,
    cloudinaryApiSecretEncrypted: _case,
    cloudinaryFolder: _cf,
    cloudinaryLastTestedAt: _clta,
    cloudinaryLastTestOk: _clto,
    cloudinaryLastError: _cle,
    ...rest
  } = s;

  return {
    ...rest,
    websiteName: s.websiteName || s.storeName,
    storeUrl: s.storeUrl || 'https://laprimora.in',
    officialEmail: s.officialEmail || 'laprimoraclothing@gmail.com',
    country: s.country || 'India',
    freeShippingThreshold: Number(s.freeShippingThreshold),
    socials: normalizeSocialsList(s.socials),
    usefulLinks: normalizeUsefulLinks(s.usefulLinks),
    emailPreferences: normalizeEmailPreferences(s.emailPreferences),
    emailConfigStatus: getEmailConfigStatus(),
    mediaStorage: formatCloudinaryPublicStatus(s),
  };
};

export const getStoreSettings = async () => {
  const s = await getOrCreateStoreSettings();
  return formatAdminStoreSettings(s);
};

export const getAdminEmailStatus = async () => getEmailConfigStatus();

export const updateStoreSettings = async (input, actorUser) => {
  const existing = await getOrCreateStoreSettings();

  if (input.logoUrl && String(input.logoUrl).startsWith('data:')) {
    throw new ApiError(
      422,
      'Store logo must be an uploaded URL or /uploads path (not Base64)',
      { code: 'INVALID_LOGO_URL' }
    );
  }
  if (input.faviconUrl && String(input.faviconUrl).startsWith('data:')) {
    throw new ApiError(
      422,
      'Favicon must be an uploaded URL or /uploads path (not Base64)',
      { code: 'INVALID_FAVICON_URL' }
    );
  }

  const nextSocials =
    input.socials !== undefined ? normalizeSocialsList(input.socials) : undefined;
  const nextUsefulLinks =
    input.usefulLinks !== undefined ? normalizeUsefulLinks(input.usefulLinks) : undefined;
  const nextEmailPrefs =
    input.emailPreferences !== undefined
      ? normalizeEmailPreferences({
          ...normalizeEmailPreferences(existing.emailPreferences),
          ...input.emailPreferences,
        })
      : undefined;

  const updated = await prisma.storeSettings.update({
    where: { id: existing.id },
    data: {
      ...(input.storeName !== undefined ? { storeName: input.storeName } : {}),
      ...(input.websiteName !== undefined ? { websiteName: input.websiteName } : {}),
      ...(input.storeTagline !== undefined ? { storeTagline: input.storeTagline } : {}),
      ...(input.businessDescription !== undefined
        ? { businessDescription: input.businessDescription }
        : {}),
      ...(input.storeUrl !== undefined ? { storeUrl: input.storeUrl } : {}),
      ...(input.logoUrl !== undefined ? { logoUrl: input.logoUrl } : {}),
      ...(input.faviconUrl !== undefined ? { faviconUrl: input.faviconUrl } : {}),
      ...(input.officialEmail !== undefined ? { officialEmail: input.officialEmail } : {}),
      ...(input.supportEmail !== undefined ? { supportEmail: input.supportEmail } : {}),
      ...(input.supportPhone !== undefined ? { supportPhone: input.supportPhone } : {}),
      ...(input.alternatePhone !== undefined ? { alternatePhone: input.alternatePhone } : {}),
      ...(input.whatsappNumber !== undefined ? { whatsappNumber: input.whatsappNumber } : {}),
      ...(input.supportHours !== undefined ? { supportHours: input.supportHours } : {}),
      ...(input.supportInfo !== undefined ? { supportInfo: input.supportInfo } : {}),
      ...(input.country !== undefined ? { country: input.country } : {}),
      ...(input.state !== undefined ? { state: input.state } : {}),
      ...(input.city !== undefined ? { city: input.city } : {}),
      ...(input.postalCode !== undefined ? { postalCode: input.postalCode } : {}),
      ...(input.address !== undefined ? { address: input.address } : {}),
      ...(input.currency !== undefined ? { currency: input.currency } : {}),
      ...(input.timezone !== undefined ? { timezone: input.timezone } : {}),
      ...(input.gstin !== undefined ? { gstin: input.gstin } : {}),
      ...(input.pan !== undefined ? { pan: input.pan } : {}),
      ...(input.returnWindow !== undefined ? { returnWindow: input.returnWindow } : {}),
      ...(input.freeShippingThreshold !== undefined
        ? { freeShippingThreshold: Number(input.freeShippingThreshold) }
        : {}),
      ...(input.storeStatus !== undefined ? { storeStatus: input.storeStatus } : {}),
      ...(input.maintenanceMode !== undefined
        ? { storeStatus: input.maintenanceMode ? 'Maintenance' : 'Online' }
        : {}),
      ...(input.announcementText !== undefined ? { announcementText: input.announcementText } : {}),
      ...(input.maintenanceMessage !== undefined
        ? { maintenanceMessage: input.maintenanceMessage }
        : {}),
      ...(input.footerDescription !== undefined
        ? { footerDescription: input.footerDescription }
        : {}),
      ...(input.copyrightText !== undefined ? { copyrightText: input.copyrightText } : {}),
      ...(nextUsefulLinks !== undefined ? { usefulLinks: nextUsefulLinks } : {}),
      ...(nextSocials !== undefined ? { socials: nextSocials } : {}),
      ...(nextEmailPrefs !== undefined ? { emailPreferences: nextEmailPrefs } : {}),
    },
  });

  await recordAuditLog({
    actorUserId: actorUser.id,
    action: 'STORE_SETTINGS_UPDATED',
    entityType: 'StoreSettings',
    entityId: updated.id,
    summary: `Updated store settings for "${updated.storeName}"`,
  });

  return formatAdminStoreSettings(updated);
};

const formatPaymentSettings = (p) => {
  const secretConfigured = Boolean(process.env.RAZORPAY_KEY_SECRET || process.env.RAZORPAY_KEY_ID);
  return {
    id: p.id,
    upiEnabled: p.upiEnabled,
    upiVpa: p.upiVpa || '',
    razorpayEnabled: p.razorpayEnabled,
    razorpayKeyId: p.razorpayKeyId || '',
    razorpayTestMode: p.razorpayTestMode,
    stripeEnabled: p.stripeEnabled,
    stripePublishableKey: p.stripePublishableKey || '',
    codEnabled: p.codEnabled,
    codExtraFee: Number(p.codExtraFee),
    codMinOrder: Number(p.codMinOrder),
    codMaxOrder: Number(p.codMaxOrder),
    updatedAt: p.updatedAt,
    razorpay: {
      enabled: p.razorpayEnabled,
      mode: p.razorpayTestMode ? 'test' : 'live',
      keyId: p.razorpayKeyId || '',
      secretConfigured,
    },
    stripe: {
      enabled: p.stripeEnabled,
      mode: 'test',
      publicKey: p.stripePublishableKey || '',
    },
    cod: {
      enabled: p.codEnabled,
      minOrderAmount: Number(p.codMinOrder),
      maxOrderAmount: Number(p.codMaxOrder),
      extraFee: Number(p.codExtraFee),
    },
    upiDirect: {
      enabled: p.upiEnabled,
      vpa: p.upiVpa || '',
    },
  };
};

export const getPaymentSettings = async () => {
  const p = await getOrCreatePaymentSettings();
  return formatPaymentSettings(p);
};

export const updatePaymentSettings = async (input, actorUser) => {
  const existing = await getOrCreatePaymentSettings();

  const resolvedUpiEnabled = input.upiDirect?.enabled ?? input.upiEnabled;
  const resolvedUpiVpa = input.upiDirect?.vpa ?? input.upiVpa;
  const resolvedRzEnabled = input.razorpay?.enabled ?? input.razorpayEnabled;
  const resolvedRzKeyId = input.razorpay?.keyId ?? input.razorpayKeyId;
  const resolvedRzTestMode =
    input.razorpay?.mode !== undefined
      ? input.razorpay.mode === 'test'
      : input.razorpayTestMode;
  const resolvedStripeEnabled = input.stripe?.enabled ?? input.stripeEnabled;
  const resolvedStripeKey = input.stripe?.publicKey ?? input.stripePublishableKey;
  const resolvedCodEnabled = input.cod?.enabled ?? input.codEnabled;
  const resolvedCodExtraFee = input.cod?.extraFee ?? input.codExtraFee;
  const resolvedCodMinOrder = input.cod?.minOrderAmount ?? input.codMinOrder;
  const resolvedCodMaxOrder =
    input.cod?.maxOrderAmount ?? input.codMaxOrder ?? input.codMaxAmount;

  const updated = await prisma.paymentSettings.update({
    where: { id: existing.id },
    data: {
      ...(resolvedUpiEnabled !== undefined ? { upiEnabled: Boolean(resolvedUpiEnabled) } : {}),
      ...(resolvedUpiVpa !== undefined ? { upiVpa: resolvedUpiVpa } : {}),
      ...(resolvedRzEnabled !== undefined ? { razorpayEnabled: Boolean(resolvedRzEnabled) } : {}),
      ...(resolvedRzKeyId !== undefined ? { razorpayKeyId: resolvedRzKeyId } : {}),
      ...(resolvedRzTestMode !== undefined ? { razorpayTestMode: Boolean(resolvedRzTestMode) } : {}),
      ...(resolvedStripeEnabled !== undefined ? { stripeEnabled: Boolean(resolvedStripeEnabled) } : {}),
      ...(resolvedStripeKey !== undefined ? { stripePublishableKey: resolvedStripeKey } : {}),
      ...(resolvedCodEnabled !== undefined ? { codEnabled: Boolean(resolvedCodEnabled) } : {}),
      ...(resolvedCodExtraFee !== undefined ? { codExtraFee: Number(resolvedCodExtraFee) } : {}),
      ...(resolvedCodMinOrder !== undefined ? { codMinOrder: Number(resolvedCodMinOrder) } : {}),
      ...(resolvedCodMaxOrder !== undefined ? { codMaxOrder: Number(resolvedCodMaxOrder) } : {}),
    },
  });

  await recordAuditLog({
    actorUserId: actorUser.id,
    action: 'PAYMENT_SETTINGS_UPDATED',
    entityType: 'PaymentSettings',
    entityId: updated.id,
    summary: 'Updated payment gateway configuration',
  });

  return formatPaymentSettings(updated);
};

export const getShippingSettings = async () => {
  const [settings, couriers] = await Promise.all([
    getOrCreateShippingSettings(),
    prisma.courier.findMany({ orderBy: { name: 'asc' } }),
  ]);

  const partners = couriers.map((c) => ({
    id: c.id,
    code: c.code,
    name: c.name,
    serviceType: c.serviceType,
    trackingBaseUrl: c.trackingBaseUrl,
    trackingPrefix: `${c.code}-`,
    active: c.isActive,
    isActive: c.isActive,
  }));

  return {
    ...settings,
    freeShippingThreshold: Number(settings.freeShippingThreshold),
    standardRate: Number(settings.standardRate),
    defaultShippingCharge: Number(settings.standardRate),
    expressRate: Number(settings.expressRate),
    expressShippingCharge: Number(settings.expressRate),
    estimatedDays: settings.estimatedDays,
    estimatedDeliveryDays: settings.estimatedDays,
    couriers,
    partners,
  };
};

export const updateShippingSettings = async (input, actorUser) => {
  const existing = await getOrCreateShippingSettings();
  const nextStandardRate =
    input.standardRate ?? input.defaultShippingCharge ?? input.flatShippingFee;
  const nextExpressRate = input.expressRate ?? input.expressShippingCharge;
  const rawEstimated = input.estimatedDays ?? input.estimatedDeliveryDays;
  const nextEstimatedDays =
    rawEstimated !== undefined
      ? typeof rawEstimated === 'number'
        ? `${rawEstimated} Business Days`
        : String(rawEstimated).trim()
      : undefined;

  const updated = await prisma.shippingSettings.update({
    where: { id: existing.id },
    data: {
      ...(input.freeShippingThreshold !== undefined
        ? { freeShippingThreshold: Number(input.freeShippingThreshold) }
        : {}),
      ...(nextStandardRate !== undefined ? { standardRate: Number(nextStandardRate) } : {}),
      ...(nextExpressRate !== undefined ? { expressRate: Number(nextExpressRate) } : {}),
      ...(nextEstimatedDays !== undefined ? { estimatedDays: nextEstimatedDays } : {}),
      ...(input.serviceablePincodes !== undefined
        ? { serviceablePincodes: input.serviceablePincodes }
        : {}),
    },
  });

  const courierList = input.couriers || input.partners;
  if (Array.isArray(courierList)) {
    for (const c of courierList) {
      const activeFlag = c.isActive !== undefined ? Boolean(c.isActive) : c.active;
      if (c.id) {
        const matched = await prisma.courier.findFirst({
          where: { OR: [{ id: c.id }, { code: String(c.id).toUpperCase() }] },
        });
        if (matched && activeFlag !== undefined) {
          await prisma.courier.update({
            where: { id: matched.id },
            data: { isActive: Boolean(activeFlag) },
          });
        } else if (!matched && c.name) {
          const code = String(c.code || c.id).trim().toUpperCase().slice(0, 40);
          await prisma.courier.upsert({
            where: { code },
            update: { isActive: activeFlag !== undefined ? Boolean(activeFlag) : true },
            create: {
              name: c.name.trim(),
              code,
              serviceType: c.serviceType || 'Standard & Express',
              isActive: activeFlag !== undefined ? Boolean(activeFlag) : true,
            },
          });
        }
      }
    }
  }

  await recordAuditLog({
    actorUserId: actorUser.id,
    action: 'SHIPPING_SETTINGS_UPDATED',
    entityType: 'ShippingSettings',
    entityId: updated.id,
    summary: 'Updated shipping and courier settings',
  });

  return getShippingSettings();
};

export const upsertCourier = async (input) => {
  const code = input.code.trim().toUpperCase();
  return prisma.courier.upsert({
    where: { code },
    update: {
      name: input.name.trim(),
      serviceType: input.serviceType || 'Standard & Express',
      trackingBaseUrl: input.trackingBaseUrl || null,
      isActive: input.isActive !== undefined ? Boolean(input.isActive) : true,
    },
    create: {
      name: input.name.trim(),
      code,
      serviceType: input.serviceType || 'Standard & Express',
      trackingBaseUrl: input.trackingBaseUrl || null,
      isActive: input.isActive !== undefined ? Boolean(input.isActive) : true,
    },
  });
};
