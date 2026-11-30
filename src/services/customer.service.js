import { prisma } from '../config/database.js';
import { ApiError } from '../utils/ApiError.js';
import { buildPaginationMeta, parsePagination } from '../utils/pagination.js';
import { recordAuditLog } from './audit.service.js';

const formatSegmentLabel = (seg) => (seg === 'At_Risk' ? 'At Risk' : seg);

const normalizeSegmentEnum = (seg) => {
  if (!seg) return undefined;
  if (seg === 'At Risk' || seg === 'At_Risk') return 'At_Risk';
  return seg;
};

const formatCustomer = (c) => ({
  id: c.id,
  _id: c.id,
  userId: c.userId,
  name: c.name,
  email: c.email,
  phone: c.phone || '',
  city: c.city || '',
  segment: formatSegmentLabel(c.segment),
  totalOrders: c.totalOrders,
  totalSpent: Number(c.totalSpent),
  averageOrderValue: Number(c.averageOrderValue),
  lastPurchaseAt: c.lastPurchaseAt,
  lastPurchase: c.lastPurchaseAt,
  notes: c.notes || '',
  avatar: c.user?.avatarUrl || null,
  createdAt: c.createdAt,
  updatedAt: c.updatedAt,
});

export const listCustomers = async (query = {}) => {
  const { page, limit, skip } = parsePagination(query, { page: 1, limit: 25, maxLimit: 100 });
  const where = {};

  if (query.segment && query.segment !== 'All') {
    where.segment = normalizeSegmentEnum(query.segment);
  }
  if (query.search) {
    where.OR = [
      { name: { contains: query.search } },
      { email: { contains: query.search } },
      { city: { contains: query.search } },
      { phone: { contains: query.search } },
    ];
  }

  const [total, customers] = await Promise.all([
    prisma.customerProfile.count({ where }),
    prisma.customerProfile.findMany({
      where,
      include: {
        user: { select: { avatarUrl: true, status: true } },
      },
      orderBy: [{ totalSpent: 'desc' }, { createdAt: 'desc' }],
      skip,
      take: limit,
    }),
  ]);

  return {
    customers: customers.map(formatCustomer),
    meta: buildPaginationMeta({ page, limit, total }),
  };
};

export const SEGMENT_RULES = Object.freeze({
  VIP: 'Lifetime spend >= ₹10,000 or >= 5 active orders',
  Returning: '2 to 4 completed/active orders within recency window',
  New: '0 or 1 order within recency window',
  'At Risk': 'No order in the past 45–90 days',
  Inactive: 'No order in the past 90+ days after prior purchase',
});

export const getCustomerSegmentsSummary = async () => {
  await syncStaleCustomerSegments();

  const grouped = await prisma.customerProfile.groupBy({
    by: ['segment'],
    _count: { id: true },
    _sum: { totalSpent: true, totalOrders: true },
    _avg: { averageOrderValue: true },
  });

  const orderedSegments = ['VIP', 'Returning', 'New', 'At_Risk', 'Inactive'];
  const map = new Map(grouped.map((g) => [g.segment, g]));

  return orderedSegments.map((segEnum) => {
    const g = map.get(segEnum);
    const label = formatSegmentLabel(segEnum);
    return {
      segment: label,
      rule: SEGMENT_RULES[label] || '',
      count: g?._count?.id || 0,
      totalRevenue: Number(g?._sum?.totalSpent || 0),
      totalOrders: g?._sum?.totalOrders || 0,
      averageOrderValue: Number(g?._avg?.averageOrderValue || 0),
    };
  });
};

export const getCustomerById = async (id) => {
  const customer = await prisma.customerProfile.findUnique({
    where: { id },
    include: {
      user: { select: { id: true, avatarUrl: true, status: true } },
      orders: {
        orderBy: { createdAt: 'desc' },
        include: { items: true },
        take: 25,
      },
    },
  });

  if (!customer) {
    throw new ApiError(404, 'Customer not found', { code: 'CUSTOMER_NOT_FOUND' });
  }

  return {
    ...formatCustomer(customer),
    orders: customer.orders.map((o) => ({
      ...o,
      _id: o.id,
      subtotal: Number(o.subtotal),
      discountAmount: Number(o.discountAmount),
      shippingFee: Number(o.shippingFee),
      taxAmount: Number(o.taxAmount),
      totalAmount: Number(o.totalAmount),
      items: o.items.map((it) => ({
        ...it,
        unitPrice: Number(it.unitPrice),
        lineTotal: Number(it.lineTotal),
      })),
    })),
  };
};

export const createCustomerByAdmin = async (input, actorUser = null) => {
  const email = input.email.trim().toLowerCase();

  const existingProfile = await prisma.customerProfile.findUnique({ where: { email } });
  if (existingProfile) {
    throw new ApiError(409, 'A customer profile with this email already exists', {
      code: 'DUPLICATE_CUSTOMER_EMAIL',
    });
  }

  const existingUser = await prisma.user.findUnique({
    where: { email },
    select: { id: true },
  });

  try {
    const created = await prisma.$transaction(async (tx) => {
      const profile = await tx.customerProfile.create({
        data: {
          userId: existingUser?.id || null,
          name: input.name.trim(),
          email,
          phone: input.phone?.trim() || null,
          city: input.city?.trim() || null,
          segment: normalizeSegmentEnum(input.segment) || 'New',
          notes: input.notes?.trim() || null,
        },
        include: {
          user: { select: { avatarUrl: true, status: true } },
        },
      });

      await recordAuditLog(
        {
          actorUserId: actorUser?.id || null,
          action: 'CUSTOMER_CREATED',
          entityType: 'CustomerProfile',
          entityId: profile.id,
          summary: `Created customer profile "${profile.name}" (${profile.email})`,
        },
        tx
      );

      return profile;
    });

    return formatCustomer(created);
  } catch (err) {
    if (err?.code === 'P2002') {
      throw new ApiError(409, 'A customer profile with this email already exists', {
        code: 'DUPLICATE_CUSTOMER_EMAIL',
      });
    }
    throw err;
  }
};

export const updateCustomerProfileByAdmin = async (id, input) => {
  const existing = await prisma.customerProfile.findUnique({ where: { id } });
  if (!existing) {
    throw new ApiError(404, 'Customer not found', { code: 'CUSTOMER_NOT_FOUND' });
  }

  const updated = await prisma.customerProfile.update({
    where: { id },
    data: {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.phone !== undefined ? { phone: input.phone } : {}),
      ...(input.city !== undefined ? { city: input.city } : {}),
      ...(input.segment !== undefined ? { segment: normalizeSegmentEnum(input.segment) } : {}),
      ...(input.notes !== undefined ? { notes: input.notes } : {}),
    },
    include: {
      user: { select: { avatarUrl: true, status: true } },
    },
  });

  return formatCustomer(updated);
};

export const classifyCustomerSegment = ({
  totalOrders = 0,
  totalSpent = 0,
  lastPurchaseAt = null,
}) => {
  if (lastPurchaseAt) {
    const daysSinceLast = (Date.now() - new Date(lastPurchaseAt).getTime()) / 86400000;
    if (daysSinceLast > 90 && totalOrders > 0) return 'Inactive';
    if (daysSinceLast > 45 && totalOrders > 0 && totalSpent < 10000) return 'At_Risk';
  }
  if (totalSpent >= 10000 || totalOrders >= 5) return 'VIP';
  if (totalOrders >= 2) return 'Returning';
  return 'New';
};

export const syncStaleCustomerSegments = async () => {
  const now = Date.now();
  const inactiveCutoff = new Date(now - 90 * 86400000);
  const atRiskCutoff = new Date(now - 45 * 86400000);

  await prisma.customerProfile.updateMany({
    where: {
      totalOrders: { gt: 0 },
      lastPurchaseAt: { lt: inactiveCutoff },
      segment: { not: 'Inactive' },
    },
    data: { segment: 'Inactive' },
  });

  await prisma.customerProfile.updateMany({
    where: {
      totalOrders: { gt: 0 },
      totalSpent: { lt: 10000 },
      lastPurchaseAt: { lt: atRiskCutoff, gte: inactiveCutoff },
      segment: { in: ['New', 'Returning'] },
    },
    data: { segment: 'At_Risk' },
  });
};

/**
 * Recomputes customer LTV, totalOrders, AOV, lastPurchaseAt, and segment inside a transaction.
 */
export const recalculateCustomerMetrics = async (customerProfileId, txClient = prisma) => {
  const orders = await txClient.order.findMany({
    where: {
      customerProfileId,
      orderStatus: { notIn: ['Cancelled', 'Returned'] },
      paymentStatus: { not: 'Failed' },
    },
    select: {
      totalAmount: true,
      createdAt: true,
    },
    orderBy: { createdAt: 'desc' },
  });

  const totalOrders = orders.length;
  const totalSpent = orders.reduce((sum, o) => sum + Number(o.totalAmount), 0);
  const averageOrderValue = totalOrders > 0 ? Math.round((totalSpent / totalOrders) * 100) / 100 : 0;
  const lastPurchaseAt = orders[0]?.createdAt || null;

  const segment = classifyCustomerSegment({ totalOrders, totalSpent, lastPurchaseAt });

  return txClient.customerProfile.update({
    where: { id: customerProfileId },
    data: {
      totalOrders,
      totalSpent,
      averageOrderValue,
      lastPurchaseAt,
      segment,
    },
  });
};
