import crypto from 'node:crypto';
import { prisma } from '../config/database.js';
import { ApiError } from '../utils/ApiError.js';
import { INTERNAL_ROLES, ROLES } from '../utils/constants.js';
import { roundCurrency } from '../utils/formatters.js';
import { buildPaginationMeta, parsePagination } from '../utils/pagination.js';
import { recordAuditLog } from './audit.service.js';
import { calculateCouponDiscount } from './cart.service.js';
import { recalculateCustomerMetrics } from './customer.service.js';
import { applyStockAdjustment } from './inventory.service.js';
import { createNotification } from './notification.service.js';
import { sendOrderCancellationEmail, sendOrderConfirmationEmail } from './email.service.js';
import { applyWalletMutation } from './wallet.service.js';

const generateRefundReference = () =>
  `RFND-${Date.now().toString().slice(-6)}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

const VALID_TRANSITIONS = {
  Pending: ['Confirmed', 'Processing', 'Cancelled'],
  Confirmed: ['Processing', 'Shipped', 'Cancelled'],
  Processing: ['Shipped', 'Cancelled'],
  Shipped: ['Delivered', 'Returned'],
  Delivered: ['Returned'],
  Cancelled: [],
  Returned: [],
};

const ORDER_INCLUDE = {
  items: true,
  timelines: { orderBy: { createdAt: 'asc' } },
  shipments: { orderBy: { createdAt: 'desc' } },
  payments: {
    include: {
      submittedBy: { select: { id: true, name: true, email: true } },
      verifiedBy: { select: { id: true, name: true, email: true } },
    },
    orderBy: { createdAt: 'desc' },
  },
  returns: { orderBy: { requestedAt: 'desc' } },
  refunds: { orderBy: { createdAt: 'desc' } },
  customerProfile: {
    select: { id: true, name: true, email: true, phone: true, city: true, segment: true },
  },
  user: {
    select: { id: true, name: true, email: true, phone: true, avatarUrl: true },
  },
};

export const formatOrder = (order) => ({
  id: order.id,
  _id: order.id,
  orderNumber: order.orderNumber,
  userId: order.userId,
  customerProfileId: order.customerProfileId,
  customer: order.customerProfile || {
    id: order.customerProfileId,
    name: order.shippingAddressSnapshot?.recipientName || order.shippingAddressSnapshot?.name || 'Customer',
    email: order.user?.email || '',
    phone: order.shippingAddressSnapshot?.phone || '',
  },
  subtotal: Number(order.subtotal),
  discount: Number(order.discountAmount),
  discountAmount: Number(order.discountAmount),
  couponCode: order.couponCode || null,
  shippingFee: Number(order.shippingFee),
  tax: Number(order.taxAmount),
  taxAmount: Number(order.taxAmount),
  totalAmount: Number(order.totalAmount),
  paymentMethod: order.paymentMethod,
  paymentStatus:
    order.paymentStatus === 'Pending_COD'
      ? 'Pending (COD)'
      : order.paymentStatus === 'Pending_Verification'
      ? 'Pending Verification'
      : order.paymentStatus === 'Refund_Processed'
      ? 'Refund Processed'
      : order.paymentStatus,
  orderStatus: order.orderStatus,
  fulfillmentStatus: order.fulfillmentStatus,
  shippingAddress: order.shippingAddressSnapshot,
  billingAddress: order.billingAddressSnapshot,
  courierPartner: order.courierPartner || null,
  trackingNumber: order.trackingNumber || null,
  notes: order.notes || null,
  cancellationReason: order.cancellationReason || null,
  cancelledAt: order.cancelledAt,
  items: (order.items || []).map((it) => ({
    id: it.id,
    productId: it.productId,
    variantId: it.variantId,
    name: it.productName,
    productName: it.productName,
    sku: it.productSku,
    image: it.imageUrl || null,
    size: it.size,
    color: it.color,
    quantity: it.quantity,
    unitPrice: Number(it.unitPrice),
    costPrice: Number(it.costPrice),
    taxPercent: Number(it.taxPercent),
    total: Number(it.lineTotal),
    lineTotal: Number(it.lineTotal),
  })),
  timeline: (order.timelines || []).map((t) => ({
    id: t.id,
    status: t.statusLabel,
    note: t.note,
    completed: t.completed,
    time: t.createdAt,
    createdAt: t.createdAt,
  })),
  shipments: order.shipments || [],
  payments: (order.payments || []).map((p) => ({
    ...p,
    amount: Number(p.amount),
  })),
  refunds: (order.refunds || []).map((r) => ({
    ...r,
    amount: Number(r.amount),
  })),
  createdAt: order.createdAt,
  updatedAt: order.updatedAt,
});

const generateOrderNumber = () =>
  `ORD-${Date.now().toString().slice(-5)}${Math.floor(10 + Math.random() * 89)}`;

const mapGatewayFromMethod = (methodStr = '') => {
  const lower = String(methodStr).toLowerCase();
  if (lower.includes('cod') || lower.includes('cash')) return 'cod';
  if (lower.includes('stripe')) return 'stripe';
  if (lower.includes('upi')) return 'upi_direct';
  return 'razorpay';
};

export const createOrder = async (user, input, idempotencyKeyHeader = null) => {
  const idempotencyKey = input.idempotencyKey || idempotencyKeyHeader || null;

  if (idempotencyKey) {
    const existingOrder = await prisma.order.findUnique({
      where: { idempotencyKey },
      include: ORDER_INCLUDE,
    });
    if (existingOrder) {
      if (existingOrder.userId && existingOrder.userId !== user.id) {
        throw new ApiError(403, 'Idempotency key belongs to another account', {
          code: 'FORBIDDEN',
        });
      }
      return formatOrder(existingOrder);
    }
  }

  // 1. Resolve shipping address securely
  let shippingSnapshot = null;
  if (input.addressId) {
    const addr = await prisma.address.findFirst({
      where: { id: input.addressId, userId: user.id },
    });
    if (!addr) {
      throw new ApiError(404, 'Selected shipping address not found', {
        code: 'ADDRESS_NOT_FOUND',
      });
    }
    shippingSnapshot = {
      recipientName: addr.recipientName,
      phone: addr.phone,
      type: addr.type,
      house: addr.house,
      street: addr.street,
      landmark: addr.landmark || '',
      city: addr.city,
      state: addr.state,
      pincode: addr.pincode,
      country: addr.country,
    };
  } else if (input.shippingAddress) {
    const s = input.shippingAddress;
    shippingSnapshot = {
      recipientName: s.fullName || s.recipientName || user.name,
      phone: s.phone || user.phone || '',
      type: s.type || 'Home',
      house: s.house || '',
      street: s.line1 || s.street || '',
      landmark: s.line2 || s.landmark || '',
      city: s.city,
      state: s.state,
      pincode: s.postalCode || s.pincode,
      country: s.country || 'India',
    };
  }

  if (
    !shippingSnapshot ||
    !shippingSnapshot.street ||
    !shippingSnapshot.city ||
    !shippingSnapshot.state ||
    !shippingSnapshot.pincode
  ) {
    throw new ApiError(422, 'Complete shipping address is required', {
      code: 'INVALID_SHIPPING_ADDRESS',
    });
  }

  // 2. Load items from authenticated Cart OR validated item references
  let sourceItems = [];
  let usedUserCart = false;
  let cartCouponCode = null;

  const cart = await prisma.cart.findUnique({
    where: { userId: user.id },
    include: { items: true },
  });

  if (Array.isArray(input.items) && input.items.length > 0) {
    sourceItems = input.items.map((it) => ({
      productId: it.productId,
      variantId: it.variantId || null,
      size: it.size || null,
      color: it.color || null,
      quantity: Number(it.quantity) || 1,
    }));
  } else if (cart && cart.items.length > 0) {
    usedUserCart = true;
    cartCouponCode = cart.appliedCouponCode;
    sourceItems = cart.items.map((it) => ({
      productId: it.productId,
      variantId: it.variantId,
      size: it.size,
      color: it.color,
      quantity: it.quantity,
    }));
  }

  if (sourceItems.length === 0) {
    throw new ApiError(400, 'Your cart is empty. Add items before placing an order.', {
      code: 'EMPTY_CART',
    });
  }

  // 3. Validate payment & shipping settings
  const [shippingSettings, paymentSettings] = await Promise.all([
    prisma.shippingSettings.findFirst(),
    prisma.paymentSettings.findFirst(),
  ]);

  const gateway = mapGatewayFromMethod(input.paymentMethod);
  const isCod = gateway === 'cod';
  const isUpiDirect = gateway === 'upi_direct';

  if (isCod && paymentSettings && !paymentSettings.codEnabled) {
    throw new ApiError(400, 'Cash on Delivery is currently disabled', {
      code: 'COD_DISABLED',
    });
  }
  if (isUpiDirect && paymentSettings && !paymentSettings.upiEnabled) {
    throw new ApiError(400, 'UPI payment is currently disabled', {
      code: 'UPI_DISABLED',
    });
  }

  const orderRecord = await prisma.$transaction(async (tx) => {
    // Ensure CustomerProfile exists for user
    const dbUser = await tx.user.findUnique({ where: { id: user.id } });
    if (!dbUser) {
      throw new ApiError(401, 'User account not found', { code: 'UNAUTHORIZED' });
    }

    let customerProfile = await tx.customerProfile.findFirst({
      where: { OR: [{ userId: user.id }, { email: dbUser.email }] },
    });
    if (!customerProfile) {
      customerProfile = await tx.customerProfile.create({
        data: {
          userId: user.id,
          name: dbUser.name,
          email: dbUser.email,
          phone: dbUser.phone || shippingSnapshot.phone || null,
          city: shippingSnapshot.city || null,
          segment: 'New',
        },
      });
    }

    // 4. Verify products/variants & build immutable order item snapshots
    let subtotal = 0;
    let taxAmount = 0;
    const orderItemsData = [];

    for (const src of sourceItems) {
      if (!Number.isInteger(src.quantity) || src.quantity <= 0) {
        throw new ApiError(422, 'Item quantity must be a positive integer', {
          code: 'VALIDATION_ERROR',
        });
      }

      const product = await tx.product.findFirst({
        where: { id: src.productId, status: 'Published' },
        include: {
          variants: true,
          images: { orderBy: { sortOrder: 'asc' }, take: 1 },
        },
      });
      if (!product) {
        throw new ApiError(404, `Product ${src.productId} is unavailable`, {
          code: 'PRODUCT_NOT_FOUND',
        });
      }

      let variant = null;
      if (src.variantId) {
        variant = product.variants.find((v) => v.id === src.variantId);
        if (!variant) {
          throw new ApiError(404, `Variant not found for ${product.name}`, {
            code: 'VARIANT_NOT_FOUND',
          });
        }
      } else if (product.variants.length > 0) {
        variant =
          product.variants.find(
            (v) =>
              (!src.size || v.size === src.size) &&
              (!src.color || src.color === 'Default' || v.color === src.color)
          ) ||
          product.variants.find((v) => !src.size || v.size === src.size) ||
          product.variants[0];
      }

      const unitPrice =
        variant?.priceOverride !== null && variant?.priceOverride !== undefined
          ? Number(variant.priceOverride)
          : Number(product.price);
      const costPrice = product.costPrice !== null ? Number(product.costPrice) : 0;
      const taxPercent = Number(product.taxPercent ?? 5);
      const lineTotal = roundCurrency(unitPrice * src.quantity);
      const lineTax = roundCurrency((lineTotal * taxPercent) / 100);

      subtotal = roundCurrency(subtotal + lineTotal);
      taxAmount = roundCurrency(taxAmount + lineTax);

      orderItemsData.push({
        productId: product.id,
        variantId: variant?.id || null,
        productName: product.name,
        productSku: variant?.sku || product.sku,
        imageUrl: product.images?.[0]?.url || null,
        size: variant?.size || src.size || null,
        color: variant?.color || src.color || null,
        quantity: src.quantity,
        unitPrice,
        costPrice,
        taxPercent,
        lineTotal,
      });
    }

    // 5. Coupon calculation & atomic redemption check
    const couponCodeToUse = input.couponCode || cartCouponCode || null;
    let appliedCoupon = null;
    let discountAmount = 0;
    let freeShippingCoupon = false;

    if (couponCodeToUse) {
      const check = await calculateCouponDiscount(couponCodeToUse, subtotal, user.id, tx);
      if (check.invalidReason || !check.coupon) {
        throw new ApiError(400, check.invalidReason || 'Invalid coupon code', {
          code: 'INVALID_COUPON',
        });
      }
      appliedCoupon = check.coupon;
      discountAmount = check.discountAmount;
      freeShippingCoupon = check.freeShipping;

      const updatedCoupon = await tx.coupon.updateMany({
        where: {
          id: appliedCoupon.id,
          status: 'Active',
        },
        data: { usedCount: { increment: 1 } },
      });

      const refreshedCoupon = await tx.coupon.findUnique({ where: { id: appliedCoupon.id } });
      if (
        updatedCoupon.count === 0 ||
        !refreshedCoupon ||
        (refreshedCoupon.usageLimit !== null && refreshedCoupon.usedCount > refreshedCoupon.usageLimit)
      ) {
        throw new ApiError(409, 'Coupon usage limit exceeded', { code: 'COUPON_LIMIT_REACHED' });
      }
    }

    // 6. Shipping fee & COD fee
    const freeThreshold = shippingSettings ? Number(shippingSettings.freeShippingThreshold) : 999;
    const baseShipping = shippingSettings ? Number(shippingSettings.standardRate) : 50;
    const codExtraFee = isCod && paymentSettings ? Number(paymentSettings.codExtraFee || 0) : 0;
    const shippingFee =
      subtotal >= freeThreshold || freeShippingCoupon
        ? codExtraFee
        : roundCurrency(baseShipping + codExtraFee);

    let totalAmount = Math.max(0, roundCurrency(subtotal - discountAmount + shippingFee + taxAmount));

    if (isCod && paymentSettings) {
      const minCod = Number(paymentSettings.codMinOrder || 0);
      const maxCod = Number(paymentSettings.codMaxOrder || 10000);
      if (totalAmount < minCod || totalAmount > maxCod) {
        throw new ApiError(
          400,
          `Cash on Delivery is allowed only for orders between ₹${minCod} and ₹${maxCod}`,
          { code: 'COD_LIMIT_EXCEEDED' }
        );
      }
    }

    // 7. Optional affiliate attribution
    let affiliateId = null;
    if (input.affiliateCode) {
      const aff = await tx.affiliate.findFirst({
        where: { partnerCode: input.affiliateCode.trim().toUpperCase(), status: 'Active' },
      });
      if (aff) {
        affiliateId = aff.id;
      }
    }

    // 8. Wallet debit if requested
    const requestedWalletAmount = roundCurrency(input.walletAmount || 0);
    if (requestedWalletAmount > 0) {
      if (requestedWalletAmount > totalAmount) {
        throw new ApiError(400, 'Wallet amount cannot exceed total payable amount', {
          code: 'INVALID_WALLET_AMOUNT',
        });
      }
      totalAmount = roundCurrency(totalAmount - requestedWalletAmount);
    }

    const orderNumber = generateOrderNumber();

    const createdOrder = await tx.order.create({
      data: {
        orderNumber,
        userId: user.id,
        customerProfileId: customerProfile.id,
        affiliateId,
        idempotencyKey,
        subtotal,
        discountAmount,
        couponCode: appliedCoupon?.code || null,
        shippingFee,
        taxAmount,
        totalAmount,
        paymentMethod: input.paymentMethod || (isCod ? 'Cash on Delivery' : 'Razorpay'),
        paymentStatus: isCod ? 'Pending_COD' : 'Pending',
        orderStatus: isCod ? 'Confirmed' : 'Pending',
        fulfillmentStatus: 'Unfulfilled',
        shippingAddressSnapshot: shippingSnapshot,
        billingAddressSnapshot: input.billingAddress || shippingSnapshot,
        courierPartner: input.courierPartner || null,
        notes: input.notes || null,
        items: { create: orderItemsData },
        timelines: {
          create: [
            { statusLabel: 'Order Placed', completed: true },
            ...(isCod
              ? [{ statusLabel: 'Order Confirmed (COD)', completed: true }]
              : isUpiDirect
              ? [{ statusLabel: 'Awaiting UPI Payment', completed: false }]
              : [{ statusLabel: 'Awaiting Payment Verification', completed: false }]),
          ],
        },
        payments: {
          create: {
            gateway,
            amount: totalAmount,
            currency: 'INR',
            methodType: input.paymentMethod || gateway,
            status: 'Created',
          },
        },
      },
      include: ORDER_INCLUDE,
    });

    // 9. Deduct inventory atomically & update product sales stats
    for (const item of orderItemsData) {
      await applyStockAdjustment(
        {
          productId: item.productId,
          variantId: item.variantId,
          orderId: createdOrder.id,
          quantityDelta: -item.quantity,
          movementType: 'Order_Deduct',
          reference: createdOrder.orderNumber,
          note: `Order ${createdOrder.orderNumber} item deduction`,
        },
        null,
        tx
      );

      await tx.product.update({
        where: { id: item.productId },
        data: {
          salesCount: { increment: item.quantity },
          revenueTotal: { increment: item.lineTotal },
        },
      });
    }

    // 10. Record coupon redemption, wallet debit, affiliate commission, cart clear, CRM metrics
    if (appliedCoupon) {
      await tx.couponRedemption.create({
        data: {
          couponId: appliedCoupon.id,
          userId: user.id,
          orderId: createdOrder.id,
          discountApplied: discountAmount,
        },
      });

      const couponLimits = await tx.coupon.findUnique({
        where: { id: appliedCoupon.id },
        select: { perUserLimit: true },
      });
      if (couponLimits?.perUserLimit) {
        const userCountAfter = await tx.couponRedemption.count({
          where: { couponId: appliedCoupon.id, userId: user.id },
        });
        if (userCountAfter > couponLimits.perUserLimit) {
          throw new ApiError(409, 'Per-user coupon redemption limit exceeded', {
            code: 'COUPON_USER_LIMIT_REACHED',
          });
        }
      }
    }

    if (requestedWalletAmount > 0) {
      await applyWalletMutation(
        {
          userId: user.id,
          type: 'Debit',
          amount: requestedWalletAmount,
          reason: `Redeemed on order ${createdOrder.orderNumber}`,
          referenceOrderId: createdOrder.id,
        },
        tx
      );
    }

    if (affiliateId) {
      const aff = await tx.affiliate.findUnique({ where: { id: affiliateId } });
      if (aff) {
        const commission = roundCurrency((totalAmount * Number(aff.commissionRate)) / 100);
        await tx.affiliate.update({
          where: { id: affiliateId },
          data: {
            ordersCount: { increment: 1 },
            revenueGenerated: { increment: totalAmount },
            payoutBalance: { increment: commission },
          },
        });
      }
    }

    if (usedUserCart && cart) {
      await tx.cartItem.deleteMany({ where: { cartId: cart.id } });
      await tx.cart.update({
        where: { id: cart.id },
        data: { appliedCouponCode: null },
      });
    } else if (cart && cart.items.length > 0) {
      for (const purchased of orderItemsData) {
        const match = cart.items.find(
          (ci) =>
            ci.productId === purchased.productId &&
            ((purchased.variantId && ci.variantId === purchased.variantId) ||
              (!purchased.variantId &&
                ci.size === (purchased.size || 'Free Size') &&
                ci.color === (purchased.color || 'Default')))
        );
        if (!match) continue;
        const remaining = match.quantity - purchased.quantity;
        if (remaining <= 0) {
          await tx.cartItem.delete({ where: { id: match.id } });
        } else {
          await tx.cartItem.update({
            where: { id: match.id },
            data: { quantity: remaining },
          });
        }
      }
      const leftCount = await tx.cartItem.count({ where: { cartId: cart.id } });
      if (leftCount === 0) {
        await tx.cart.update({
          where: { id: cart.id },
          data: { appliedCouponCode: null },
        });
      }
    }

    await recalculateCustomerMetrics(customerProfile.id, tx);

    await createNotification(
      {
        userId: user.id,
        title: `Order #${createdOrder.orderNumber} Placed`,
        message: `Thank you for shopping with La Primorà. Total payable: ₹${totalAmount}.`,
        type: 'order',
      },
      tx
    );

    if (isCod) {
      await createNotification(
        {
          targetRole: ROLES.ADMIN,
          title: `New Order #${createdOrder.orderNumber} (COD)`,
          message: `₹${totalAmount} COD order confirmed from ${customerProfile.name}.`,
          type: 'order',
        },
        tx
      );
    }

    return createdOrder;
  });

  const formattedOrder = formatOrder(orderRecord);
  await sendOrderConfirmationEmail({ order: formattedOrder }).catch(() => {});
  return formattedOrder;
};

export const getMyOrders = async (userId, query = {}) => {
  const { page, limit, skip } = parsePagination(query, { page: 1, limit: 20, maxLimit: 100 });
  const where = { userId };

  if (query.status && query.status !== 'All') {
    where.orderStatus = query.status;
  }

  const [total, orders] = await Promise.all([
    prisma.order.count({ where }),
    prisma.order.findMany({
      where,
      include: ORDER_INCLUDE,
      orderBy: { createdAt: 'desc' },
      skip,
      take: limit,
    }),
  ]);

  return {
    orders: orders.map(formatOrder),
    meta: buildPaginationMeta({ page, limit, total }),
  };
};

export const listAllOrders = async (query = {}) => {
  const { page, limit, skip } = parsePagination(query, { page: 1, limit: 25, maxLimit: 100 });
  const where = {};

  if (query.status && query.status !== 'All') {
    where.orderStatus = query.status;
  }
  if (query.paymentStatus && query.paymentStatus !== 'All') {
    const paymentStatusMap = {
      'Pending Verification': 'Pending_Verification',
      'Pending (COD)': 'Pending_COD',
      'Refund Processed': 'Refund_Processed',
    };
    where.paymentStatus = paymentStatusMap[query.paymentStatus] || query.paymentStatus;
  }
  if (query.customerId) {
    where.customerProfileId = query.customerId;
  }
  if (query.startDate || query.endDate) {
    where.createdAt = {};
    if (query.startDate) where.createdAt.gte = new Date(query.startDate);
    if (query.endDate) where.createdAt.lte = new Date(query.endDate);
  }
  if (query.search) {
    where.OR = [
      { orderNumber: { contains: query.search } },
      { trackingNumber: { contains: query.search } },
      { customerProfile: { name: { contains: query.search } } },
      { customerProfile: { email: { contains: query.search } } },
    ];
  }

  const [total, orders, grouped] = await Promise.all([
    prisma.order.count({ where }),
    prisma.order.findMany({
      where,
      include: ORDER_INCLUDE,
      orderBy: { createdAt: 'desc' },
      skip,
      take: limit,
    }),
    prisma.order.groupBy({
      by: ['orderStatus'],
      _count: { id: true },
    }),
  ]);

  const statusCounts = {
    All: 0,
    Pending: 0,
    Confirmed: 0,
    Processing: 0,
    Shipped: 0,
    Delivered: 0,
    Cancelled: 0,
    Returned: 0,
  };
  for (const row of grouped) {
    statusCounts[row.orderStatus] = row._count.id;
    statusCounts.All += row._count.id;
  }

  return {
    orders: orders.map(formatOrder),
    statusCounts,
    meta: buildPaginationMeta({ page, limit, total }),
  };
};

export const getOrderById = async (idOrNumber, user) => {
  const order = await prisma.order.findFirst({
    where: {
      OR: [{ id: idOrNumber }, { orderNumber: idOrNumber }],
    },
    include: ORDER_INCLUDE,
  });

  if (!order) {
    throw new ApiError(404, 'Order not found', { code: 'ORDER_NOT_FOUND' });
  }

  const isInternal = INTERNAL_ROLES.includes(user.role);
  if (!isInternal && order.userId !== user.id) {
    throw new ApiError(403, 'You do not have access to this order', { code: 'FORBIDDEN' });
  }

  return formatOrder(order);
};

export const updateOrderStatus = async (id, input, actorUser) => {
  const existing = await prisma.order.findUnique({
    where: { id },
    include: { items: true, payments: true },
  });

  if (!existing) {
    throw new ApiError(404, 'Order not found', { code: 'ORDER_NOT_FOUND' });
  }

  const nextStatus = input.status;
  if (nextStatus === 'Cancelled') {
    return cancelOrder(id, input.note || 'Cancelled by boutique staff', actorUser);
  }
  if (nextStatus === 'Returned') {
    throw new ApiError(
      400,
      'Process returns through the Returns & Exchanges workflow so inventory and refunds are tracked accurately',
      { code: 'USE_RETURNS_WORKFLOW' }
    );
  }

  const isUpiOrder =
    existing.payments?.some((p) => p.gateway === 'upi_direct') ||
    String(existing.paymentMethod || '').toLowerCase().includes('upi');

  if (input.paymentStatus === 'Paid' && isUpiOrder) {
    const hasCapturedUpi = existing.payments?.some((p) => p.status === 'Captured');
    if (!hasCapturedUpi) {
      throw new ApiError(
        400,
        'Use manual UPI verification to mark UPI orders as Paid after checking bank settlement',
        { code: 'USE_UPI_VERIFICATION' }
      );
    }
  }

  if (
    isUpiOrder &&
    existing.paymentStatus !== 'Paid' &&
    nextStatus &&
    ['Shipped', 'Delivered'].includes(nextStatus)
  ) {
    throw new ApiError(
      400,
      'Verify UPI payment before marking this order as Shipped or Delivered',
      { code: 'PAYMENT_NOT_VERIFIED' }
    );
  }

  if (nextStatus && nextStatus !== existing.orderStatus) {
    const allowed = VALID_TRANSITIONS[existing.orderStatus] || [];
    if (!allowed.includes(nextStatus)) {
      throw new ApiError(
        400,
        `Cannot transition order from "${existing.orderStatus}" to "${nextStatus}"`,
        { code: 'INVALID_STATUS_TRANSITION' }
      );
    }
  }

  const updated = await prisma.$transaction(async (tx) => {
    const fulfillmentMap = {
      Pending: 'Unfulfilled',
      Confirmed: 'Unfulfilled',
      Processing: 'Packed',
      Shipped: 'Shipped',
      Delivered: 'Delivered',
      Cancelled: 'Cancelled',
      Returned: 'Returned',
    };

    const ord = await tx.order.update({
      where: { id },
      data: {
        ...(nextStatus ? { orderStatus: nextStatus, fulfillmentStatus: fulfillmentMap[nextStatus] } : {}),
        ...(input.paymentStatus ? { paymentStatus: input.paymentStatus } : {}),
        ...(input.trackingNumber !== undefined ? { trackingNumber: input.trackingNumber } : {}),
        ...(input.courierPartner !== undefined ? { courierPartner: input.courierPartner } : {}),
      },
      include: ORDER_INCLUDE,
    });

    if (input.trackingNumber || nextStatus === 'Shipped' || nextStatus === 'Delivered') {
      const existingShipment = await tx.shipment.findFirst({ where: { orderId: id } });
      const shipmentStatus =
        nextStatus === 'Delivered'
          ? 'Delivered'
          : nextStatus === 'Shipped'
          ? 'In_Transit'
          : 'Pending_Pickup';

      if (existingShipment) {
        await tx.shipment.update({
          where: { id: existingShipment.id },
          data: {
            ...(input.courierPartner ? { courierName: input.courierPartner } : {}),
            ...(input.trackingNumber ? { awbNumber: input.trackingNumber } : {}),
            status: shipmentStatus,
            ...(nextStatus === 'Shipped' && !existingShipment.shippedAt ? { shippedAt: new Date() } : {}),
            ...(nextStatus === 'Delivered' ? { deliveredAt: new Date() } : {}),
          },
        });
      } else {
        await tx.shipment.create({
          data: {
            orderId: id,
            courierName: input.courierPartner || ord.courierPartner || 'BlueDart Express',
            awbNumber: input.trackingNumber || ord.trackingNumber || null,
            status: shipmentStatus,
            ...(nextStatus === 'Shipped' ? { shippedAt: new Date() } : {}),
            ...(nextStatus === 'Delivered' ? { deliveredAt: new Date() } : {}),
          },
        });
      }
    }

    await tx.orderTimeline.create({
      data: {
        orderId: id,
        statusLabel: nextStatus ? `Order ${nextStatus}` : 'Order Updated',
        note: input.note || null,
        completed: true,
      },
    });

    if (ord.userId && nextStatus) {
      await createNotification(
        {
          userId: ord.userId,
          title: `Order #${ord.orderNumber} ${nextStatus}`,
          message: input.trackingNumber
            ? `Your order is ${nextStatus}. Tracking AWB: ${input.trackingNumber}`
            : `Your order status is now ${nextStatus}.`,
          type: 'order',
        },
        tx
      );
    }

    await recordAuditLog(
      {
        actorUserId: actorUser?.id || null,
        action: 'ORDER_STATUS_UPDATED',
        entityType: 'Order',
        entityId: id,
        summary: `Updated order #${ord.orderNumber} to ${nextStatus || ord.orderStatus}`,
      },
      tx
    );

    return ord;
  });

  return formatOrder(updated);
};

export const cancelOrder = async (id, reason, actorUser) => {
  const order = await prisma.order.findUnique({
    where: { id },
    include: { items: true, payments: true },
  });

  if (!order) {
    throw new ApiError(404, 'Order not found', { code: 'ORDER_NOT_FOUND' });
  }

  const isInternal = INTERNAL_ROLES.includes(actorUser.role);
  if (!isInternal && order.userId !== actorUser.id) {
    throw new ApiError(403, 'You do not have permission to cancel this order', {
      code: 'FORBIDDEN',
    });
  }

  if (['Shipped', 'Delivered', 'Cancelled', 'Returned'].includes(order.orderStatus)) {
    throw new ApiError(
      400,
      `Order in "${order.orderStatus}" stage cannot be cancelled`,
      { code: 'ORDER_NOT_CANCELLABLE' }
    );
  }

  const cancelled = await prisma.$transaction(async (tx) => {
    // Conditional update prevents double cancellation & double inventory restore
    const guard = await tx.order.updateMany({
      where: {
        id,
        orderStatus: { in: ['Pending', 'Confirmed', 'Processing'] },
      },
      data: {
        orderStatus: 'Cancelled',
        fulfillmentStatus: 'Cancelled',
        cancellationReason: reason || 'Cancelled by request',
        cancelledAt: new Date(),
        ...(order.paymentStatus === 'Paid' ? { paymentStatus: 'Refunded' } : {}),
      },
    });

    if (guard.count === 0) {
      throw new ApiError(409, 'Order was already cancelled or shipped', {
        code: 'ORDER_NOT_CANCELLABLE',
      });
    }

    // Check idempotently that inventory wasn't already restored for this cancellation
    const priorRestock = await tx.inventoryMovement.count({
      where: { orderId: id, movementType: 'Order_Cancel_Restock' },
    });

    if (priorRestock === 0) {
      for (const item of order.items) {
        await applyStockAdjustment(
          {
            productId: item.productId,
            variantId: item.variantId,
            orderId: id,
            quantityDelta: item.quantity,
            movementType: 'Order_Cancel_Restock',
            reference: order.orderNumber,
            note: `Restocked after cancellation of ${order.orderNumber}`,
          },
          null,
          tx
        );
      }
    }

    // Close pending payment claims on cancellation so submitted references are released
    await tx.payment.updateMany({
      where: {
        orderId: id,
        status: { in: ['Created', 'Authorized'] },
      },
      data: {
        status: 'Failed',
        gatewayPaymentId: null,
        verificationNote: 'Order cancelled before payment settlement',
      },
    });

    // Initiate refund record if already Paid
    if (order.paymentStatus === 'Paid') {
      const capturedPayment = order.payments.find((p) => p.status === 'Captured') || order.payments[0];
      const existingRefund = await tx.refund.findFirst({ where: { orderId: id } });
      if (!existingRefund) {
        const isExternal =
          capturedPayment && ['razorpay', 'stripe', 'upi_direct'].includes(capturedPayment.gateway);
        await tx.refund.create({
          data: {
            orderId: id,
            paymentId: capturedPayment?.id || null,
            refundReference: generateRefundReference(),
            amount: order.totalAmount,
            channel: order.paymentMethod || 'Source Payment',
            reason: reason || 'Order cancelled',
            status: 'Initiated',
            ...(isExternal ? {} : {}),
          },
        });
      }
    }

    // Reverse coupon redemption & usedCount once
    const redemption = await tx.couponRedemption.findFirst({ where: { orderId: id } });
    if (redemption) {
      const deletedRedemption = await tx.couponRedemption.deleteMany({
        where: { id: redemption.id },
      });
      if (deletedRedemption.count > 0) {
        await tx.coupon.updateMany({
          where: { id: redemption.couponId, usedCount: { gt: 0 } },
          data: { usedCount: { decrement: 1 } },
        });
      }
    }

    // Reverse eligible affiliate attribution once while preserving already-paid payout history
    if (order.affiliateId) {
      const priorAffiliateReversal = await tx.auditLog.count({
        where: { action: 'AFFILIATE_COMMISSION_REVERSED', entityType: 'Order', entityId: id },
      });
      if (priorAffiliateReversal === 0) {
        const aff = await tx.affiliate.findUnique({ where: { id: order.affiliateId } });
        if (aff) {
          const commission = roundCurrency(
            (Number(order.totalAmount) * Number(aff.commissionRate)) / 100
          );
          await tx.affiliate.update({
            where: { id: aff.id },
            data: {
              ordersCount: Math.max(0, aff.ordersCount - 1),
              revenueGenerated: Math.max(
                0,
                roundCurrency(Number(aff.revenueGenerated) - Number(order.totalAmount))
              ),
              payoutBalance: Math.max(0, roundCurrency(Number(aff.payoutBalance) - commission)),
            },
          });
          await recordAuditLog(
            {
              actorUserId: actorUser.id,
              action: 'AFFILIATE_COMMISSION_REVERSED',
              entityType: 'Order',
              entityId: id,
              summary: `Reversed ₹${commission} affiliate attribution on cancelled order #${order.orderNumber}`,
              metadata: { affiliateId: aff.id, reversedCommission: commission },
            },
            tx
          );
        }
      }
    }

    // Reverse wallet debit if any was redeemed on this order
    if (order.userId) {
      const walletDebit = await tx.walletTransaction.findFirst({
        where: { referenceOrderId: id, type: 'Debit' },
      });
      if (walletDebit) {
        const priorWalletCredit = await tx.walletTransaction.count({
          where: { referenceOrderId: id, type: 'Credit' },
        });
        if (priorWalletCredit === 0) {
          await applyWalletMutation(
            {
              userId: order.userId,
              type: 'Credit',
              amount: Number(walletDebit.amount),
              reason: `Wallet refund for cancelled order ${order.orderNumber}`,
              referenceOrderId: id,
            },
            tx
          );
        }
      }
    }

    await tx.orderTimeline.create({
      data: {
        orderId: id,
        statusLabel: 'Order Cancelled',
        note: reason || 'Cancelled by request',
        completed: true,
      },
    });

    await recalculateCustomerMetrics(order.customerProfileId, tx);

    if (order.userId) {
      await createNotification(
        {
          userId: order.userId,
          title: `Order #${order.orderNumber} Cancelled`,
          message:
            order.paymentStatus === 'Paid'
              ? 'Your order has been cancelled and a refund has been initiated.'
              : 'Your order has been cancelled.',
          type: 'order',
        },
        tx
      );
    }

    await recordAuditLog(
      {
        actorUserId: actorUser.id,
        action: 'ORDER_CANCELLED',
        entityType: 'Order',
        entityId: id,
        summary: `Cancelled order #${order.orderNumber}`,
        metadata: { reason },
      },
      tx
    );

    return tx.order.findUnique({ where: { id }, include: ORDER_INCLUDE });
  });

  const formattedCancelled = formatOrder(cancelled);
  await sendOrderCancellationEmail({ order: formattedCancelled, reason }).catch(() => {});
  return formattedCancelled;
};

export const getOrderInvoice = async (id, user) => {
  const order = await getOrderById(id, user);
  const store = await prisma.storeSettings.findFirst();
  const fallbackRegion = [store?.city, store?.state, store?.country || 'India']
    .filter(Boolean)
    .join(', ');

  return {
    invoiceNumber: `INV-${order.orderNumber}`,
    issuedAt: order.createdAt,
    seller: {
      storeName: store?.storeName || 'La Primorà',
      address: store?.address || fallbackRegion,
      gstin: store?.gstin || null,
      pan: store?.pan || null,
      supportEmail: store?.supportEmail || store?.officialEmail || 'laprimoraclothing@gmail.com',
    },
    buyer: order.customer,
    shippingAddress: order.shippingAddress,
    billingAddress: order.billingAddress,
    orderNumber: order.orderNumber,
    paymentMethod: order.paymentMethod,
    paymentStatus: order.paymentStatus,
    items: order.items,
    subtotal: order.subtotal,
    discount: order.discount,
    shippingFee: order.shippingFee,
    taxAmount: order.taxAmount,
    totalAmount: order.totalAmount,
  };
};
