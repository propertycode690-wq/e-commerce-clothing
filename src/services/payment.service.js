import crypto from 'node:crypto';
import { prisma } from '../config/database.js';
import { env } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';
import { INTERNAL_ROLES } from '../utils/constants.js';
import { roundCurrency } from '../utils/formatters.js';
import { recordAuditLog } from './audit.service.js';
import { sendPaymentConfirmationEmail, sendRefundCompletedEmail } from './email.service.js';
import { createNotification } from './notification.service.js';

const getRazorpayKeys = () => ({
  keyId: process.env.RAZORPAY_KEY_ID || env.RAZORPAY_KEY_ID,
  keySecret: process.env.RAZORPAY_KEY_SECRET || env.RAZORPAY_KEY_SECRET,
});

export const isRazorpayConfigured = () => {
  const { keyId, keySecret } = getRazorpayKeys();
  return Boolean(keyId && keySecret);
};

export const createRazorpayOrder = async (orderId, user) => {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: { payments: true },
  });

  if (!order) {
    throw new ApiError(404, 'Order not found', { code: 'ORDER_NOT_FOUND' });
  }
  if (order.userId !== user.id && !INTERNAL_ROLES.includes(user.role)) {
    throw new ApiError(403, 'You do not have permission to pay for this order', {
      code: 'FORBIDDEN',
    });
  }
  if (order.paymentStatus === 'Paid') {
    throw new ApiError(409, 'Order is already paid', { code: 'ORDER_ALREADY_PAID' });
  }
  if (order.orderStatus === 'Cancelled') {
    throw new ApiError(400, 'Cannot initiate payment for a cancelled order', {
      code: 'ORDER_CANCELLED',
    });
  }

  const { keyId, keySecret } = getRazorpayKeys();
  if (!keyId || !keySecret) {
    throw new ApiError(
      503,
      'Razorpay credentials are not configured on the server. Set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in .env.',
      { code: 'RAZORPAY_NOT_CONFIGURED' }
    );
  }

  const amountPaise = Math.round(Number(order.totalAmount) * 100);
  const authHeader = Buffer.from(`${keyId}:${keySecret}`).toString('base64');

  const response = await fetch('https://api.razorpay.com/v1/orders', {
    method: 'POST',
    headers: {
      Authorization: `Basic ${authHeader}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      amount: amountPaise,
      currency: 'INR',
      receipt: order.orderNumber,
      notes: { orderId: order.id },
    }),
  });

  const data = await response.json();
  if (!response.ok || !data?.id) {
    throw new ApiError(
      502,
      data?.error?.description || 'Failed to create Razorpay gateway order',
      { code: 'RAZORPAY_ORDER_FAILED' }
    );
  }

  const payment = await prisma.payment.create({
    data: {
      orderId: order.id,
      gateway: 'razorpay',
      gatewayOrderId: data.id,
      amount: order.totalAmount,
      currency: 'INR',
      status: 'Created',
      rawPayload: data,
    },
  });

  return {
    paymentId: payment.id,
    gatewayOrderId: data.id,
    amount: amountPaise,
    currency: 'INR',
    keyId,
    orderNumber: order.orderNumber,
  };
};

export const verifyRazorpayPayment = async (
  { orderId, razorpayOrderId, razorpayPaymentId, razorpaySignature },
  user
) => {
  const { keySecret } = getRazorpayKeys();
  if (!keySecret) {
    throw new ApiError(503, 'Razorpay secret is not configured', {
      code: 'RAZORPAY_NOT_CONFIGURED',
    });
  }

  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: { customerProfile: { select: { email: true, name: true } } },
  });
  if (!order) {
    throw new ApiError(404, 'Order not found', { code: 'ORDER_NOT_FOUND' });
  }
  if (order.userId !== user.id && !INTERNAL_ROLES.includes(user.role)) {
    throw new ApiError(403, 'Forbidden payment verification', { code: 'FORBIDDEN' });
  }

  const expectedSignature = crypto
    .createHmac('sha256', keySecret)
    .update(`${razorpayOrderId}|${razorpayPaymentId}`)
    .digest('hex');

  const sigBuf = Buffer.from(String(razorpaySignature || ''));
  const expectedBuf = Buffer.from(expectedSignature);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    throw new ApiError(400, 'Invalid Razorpay payment signature', {
      code: 'INVALID_PAYMENT_SIGNATURE',
    });
  }

  // Prevent cross-order payment replay
  const existingPaymentId = await prisma.payment.findUnique({
    where: { gatewayPaymentId: razorpayPaymentId },
  });
  if (existingPaymentId && existingPaymentId.orderId !== order.id) {
    throw new ApiError(409, 'Payment ID has already been used for another order', {
      code: 'DUPLICATE_PAYMENT_ID',
    });
  }

  if (order.paymentStatus === 'Paid' && existingPaymentId?.status === 'Captured') {
    return {
      orderId: order.id,
      orderNumber: order.orderNumber,
      paymentStatus: 'Paid',
      alreadyVerified: true,
    };
  }

  await prisma.$transaction(async (tx) => {
    await tx.payment.upsert({
      where: { gatewayOrderId: razorpayOrderId },
      update: {
        gatewayPaymentId: razorpayPaymentId,
        gatewaySignature: razorpaySignature,
        status: 'Captured',
        webhookVerified: true,
      },
      create: {
        orderId: order.id,
        gateway: 'razorpay',
        gatewayOrderId: razorpayOrderId,
        gatewayPaymentId: razorpayPaymentId,
        gatewaySignature: razorpaySignature,
        amount: order.totalAmount,
        currency: 'INR',
        status: 'Captured',
      },
    });

    await tx.order.update({
      where: { id: order.id },
      data: {
        paymentStatus: 'Paid',
        orderStatus: order.orderStatus === 'Pending' ? 'Confirmed' : order.orderStatus,
      },
    });

    await tx.orderTimeline.create({
      data: {
        orderId: order.id,
        statusLabel: 'Payment Verified & Order Confirmed',
        note: `Gateway Payment ID: ${razorpayPaymentId}`,
        completed: true,
      },
    });

    if (order.userId) {
      await createNotification(
        {
          userId: order.userId,
          title: `Payment Received for #${order.orderNumber}`,
          message: `₹${Number(order.totalAmount)} payment confirmed.`,
          type: 'order',
        },
        tx
      );
    }

    await createNotification(
      {
        targetRole: 'Admin',
        title: `Order #${order.orderNumber} Confirmed (Paid)`,
        message: `₹${Number(order.totalAmount)} Razorpay payment verified (${razorpayPaymentId}).`,
        type: 'order',
      },
      tx
    );
  });

  await sendPaymentConfirmationEmail({
    order,
    paymentRef: razorpayPaymentId,
    gatewayLabel: 'Razorpay',
  }).catch(() => {});

  return {
    orderId: order.id,
    orderNumber: order.orderNumber,
    paymentStatus: 'Paid',
    alreadyVerified: false,
  };
};

export const handleRazorpayWebhook = async (rawBody, signatureHeader) => {
  const { keySecret } = getRazorpayKeys();
  const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET || keySecret;
  if (!webhookSecret) {
    throw new ApiError(503, 'Razorpay webhook secret is not configured', {
      code: 'RAZORPAY_NOT_CONFIGURED',
    });
  }

  const payloadString = typeof rawBody === 'string' ? rawBody : JSON.stringify(rawBody);
  const expected = crypto
    .createHmac('sha256', webhookSecret)
    .update(payloadString)
    .digest('hex');

  const sigBuf = Buffer.from(String(signatureHeader || ''));
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    throw new ApiError(400, 'Invalid webhook signature', {
      code: 'INVALID_WEBHOOK_SIGNATURE',
    });
  }

  const event = typeof rawBody === 'string' ? JSON.parse(rawBody) : rawBody;
  const eventType = event?.event;
  const entity = event?.payload?.payment?.entity;

  if (!entity?.order_id) {
    return { processed: false, reason: 'NO_GATEWAY_ORDER_ID' };
  }

  const paymentRecord = await prisma.payment.findUnique({
    where: { gatewayOrderId: entity.order_id },
    include: { order: { include: { customerProfile: { select: { email: true, name: true } } } } },
  });

  if (!paymentRecord) {
    return { processed: false, reason: 'PAYMENT_NOT_FOUND' };
  }

  if (eventType === 'payment.captured') {
    if (paymentRecord.status === 'Captured') {
      return { processed: true, idempotentDuplicate: true };
    }

    const paidRupees = roundCurrency((Number(entity.amount) || 0) / 100);
    if (paidRupees < Number(paymentRecord.order.totalAmount)) {
      throw new ApiError(400, 'Captured amount does not match order total', {
        code: 'AMOUNT_MISMATCH',
      });
    }

    await prisma.$transaction([
      prisma.payment.update({
        where: { id: paymentRecord.id },
        data: {
          gatewayPaymentId: entity.id || paymentRecord.gatewayPaymentId,
          status: 'Captured',
          webhookVerified: true,
          rawPayload: event,
        },
      }),
      prisma.order.update({
        where: { id: paymentRecord.orderId },
        data: {
          paymentStatus: 'Paid',
          orderStatus:
            paymentRecord.order.orderStatus === 'Pending'
              ? 'Confirmed'
              : paymentRecord.order.orderStatus,
        },
      }),
    ]);

    if (paymentRecord.order.userId) {
      await createNotification({
        userId: paymentRecord.order.userId,
        title: `Payment Received for #${paymentRecord.order.orderNumber}`,
        message: `₹${Number(paymentRecord.order.totalAmount)} payment confirmed.`,
        type: 'order',
      }).catch(() => {});
    }

    await createNotification({
      targetRole: 'Admin',
      title: `Order #${paymentRecord.order.orderNumber} Confirmed (Paid)`,
      message: `₹${Number(paymentRecord.order.totalAmount)} Razorpay webhook payment captured.`,
      type: 'order',
    }).catch(() => {});

    await sendPaymentConfirmationEmail({
      order: paymentRecord.order,
      paymentRef: entity.id || paymentRecord.gatewayOrderId,
      gatewayLabel: 'Razorpay Webhook',
    }).catch(() => {});

    return { processed: true, event: 'payment.captured' };
  }

  if (eventType === 'payment.failed') {
    if (paymentRecord.status === 'Failed') {
      return { processed: true, idempotentDuplicate: true };
    }

    await prisma.$transaction([
      prisma.payment.update({
        where: { id: paymentRecord.id },
        data: { status: 'Failed', webhookVerified: true, rawPayload: event },
      }),
      prisma.order.update({
        where: { id: paymentRecord.orderId },
        data: { paymentStatus: 'Failed' },
      }),
    ]);

    return { processed: true, event: 'payment.failed' };
  }

  return { processed: false, event: eventType };
};

export const getOrderPayments = async (orderId, user) => {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: {
      payments: {
        include: {
          submittedBy: { select: { id: true, name: true, email: true } },
          verifiedBy: { select: { id: true, name: true, email: true } },
        },
        orderBy: { createdAt: 'desc' },
      },
      refunds: true,
    },
  });
  if (!order) {
    throw new ApiError(404, 'Order not found', { code: 'ORDER_NOT_FOUND' });
  }
  if (!INTERNAL_ROLES.includes(user.role) && order.userId !== user.id) {
    throw new ApiError(403, 'Forbidden', { code: 'FORBIDDEN' });
  }

  return {
    orderId: order.id,
    orderNumber: order.orderNumber,
    paymentStatus: order.paymentStatus,
    payments: order.payments.map((p) => ({ ...p, amount: Number(p.amount) })),
    refunds: order.refunds.map((r) => ({ ...r, amount: Number(r.amount) })),
  };
};

const appendPaymentHistory = (rawPayload, entry) => {
  const base = rawPayload && typeof rawPayload === 'object' && !Array.isArray(rawPayload)
    ? rawPayload
    : {};
  const history = Array.isArray(base.history) ? base.history : [];
  return {
    ...base,
    history: [...history, { ...entry, at: new Date().toISOString() }],
  };
};

export const submitUpiReference = async (
  orderId,
  { referenceNumber, upiApp, note },
  user
) => {
  const normalizedRef = String(referenceNumber || '').trim().toUpperCase();
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: { payments: { orderBy: { createdAt: 'desc' } } },
  });

  if (!order) {
    throw new ApiError(404, 'Order not found', { code: 'ORDER_NOT_FOUND' });
  }
  if (order.userId !== user.id && !INTERNAL_ROLES.includes(user.role)) {
    throw new ApiError(403, 'You do not have permission to submit payment for this order', {
      code: 'FORBIDDEN',
    });
  }
  if (['Cancelled', 'Returned'].includes(order.orderStatus)) {
    throw new ApiError(400, 'Cannot submit payment reference for a cancelled or returned order', {
      code: 'ORDER_CANCELLED',
    });
  }
  if (order.paymentStatus === 'Paid') {
    throw new ApiError(409, 'Payment has already been verified for this order', {
      code: 'ORDER_ALREADY_PAID',
    });
  }

  const isUpiOrder =
    order.payments.some((p) => p.gateway === 'upi_direct') ||
    String(order.paymentMethod || '').toLowerCase().includes('upi');
  if (!isUpiOrder) {
    throw new ApiError(400, 'UPI payment reference submission is only supported for UPI orders', {
      code: 'INVALID_PAYMENT_METHOD',
    });
  }

  const existingUpiPayment = order.payments.find((p) => p.gateway === 'upi_direct') || null;
  if (
    existingUpiPayment &&
    existingUpiPayment.submittedReference === normalizedRef &&
    order.paymentStatus === 'Pending_Verification'
  ) {
    return {
      orderId: order.id,
      orderNumber: order.orderNumber,
      paymentStatus: 'Pending Verification',
      submittedReference: normalizedRef,
      alreadySubmitted: true,
    };
  }

  // Prevent replay of UTR references already verified or pending verification on another order
  const conflictingPayment = await prisma.payment.findFirst({
    where: {
      orderId: { not: order.id },
      OR: [
        { gatewayPaymentId: normalizedRef },
        {
          submittedReference: normalizedRef,
          status: { in: ['Authorized', 'Captured'] },
        },
      ],
    },
    select: { id: true, orderId: true },
  });
  if (conflictingPayment) {
    throw new ApiError(
      409,
      'This UPI transaction reference has already been claimed on another order',
      { code: 'DUPLICATE_UPI_REFERENCE' }
    );
  }

  const appLabel = upiApp?.trim() || 'UPI App';
  const nextRawPayload = appendPaymentHistory(existingUpiPayment?.rawPayload, {
    action: 'REFERENCE_SUBMITTED',
    reference: normalizedRef,
    upiApp: appLabel,
    note: note?.trim() || null,
    actorUserId: user.id,
    actorRole: user.role,
  });

  await prisma.$transaction(async (tx) => {
    if (existingUpiPayment) {
      const guard = await tx.payment.updateMany({
        where: {
          id: existingUpiPayment.id,
          status: { not: 'Captured' },
        },
        data: {
          status: 'Authorized',
          submittedByUserId: user.id,
          submittedReference: normalizedRef,
          submittedUpiApp: appLabel,
          submittedAt: new Date(),
          verificationNote: note?.trim() || null,
          webhookVerified: false,
          rawPayload: nextRawPayload,
        },
      });
      if (guard.count === 0) {
        throw new ApiError(409, 'Order payment is already captured', {
          code: 'ORDER_ALREADY_PAID',
        });
      }
    } else {
      await tx.payment.create({
        data: {
          orderId: order.id,
          gateway: 'upi_direct',
          amount: order.totalAmount,
          currency: 'INR',
          methodType: order.paymentMethod || 'UPI (IDBI QR)',
          status: 'Authorized',
          submittedByUserId: user.id,
          submittedReference: normalizedRef,
          submittedUpiApp: appLabel,
          submittedAt: new Date(),
          verificationNote: note?.trim() || null,
          webhookVerified: false,
          rawPayload: nextRawPayload,
        },
      });
    }

    await tx.order.update({
      where: { id: order.id },
      data: { paymentStatus: 'Pending_Verification' },
    });

    await tx.orderTimeline.create({
      data: {
        orderId: order.id,
        statusLabel: 'UPI Payment Reference Submitted',
        note: `Customer submitted UTR ${normalizedRef} via ${appLabel} (Pending Admin Verification)`,
        completed: true,
      },
    });

    await createNotification(
      {
        targetRole: 'Admin',
        title: `UPI Verification Needed: #${order.orderNumber}`,
        message: `UTR ${normalizedRef} (${appLabel}) submitted for ₹${Number(order.totalAmount)}.`,
        type: 'order',
      },
      tx
    );

    await recordAuditLog(
      {
        actorUserId: user.id,
        action: 'UPI_REFERENCE_SUBMITTED',
        entityType: 'Order',
        entityId: order.id,
        summary: `Customer submitted UPI UTR ${normalizedRef} for order #${order.orderNumber}`,
        metadata: { referenceNumber: normalizedRef, upiApp: appLabel },
      },
      tx
    );
  });

  return {
    orderId: order.id,
    orderNumber: order.orderNumber,
    paymentStatus: 'Pending Verification',
    submittedReference: normalizedRef,
    alreadySubmitted: false,
  };
};

export const verifyUpiPayment = async (
  orderId,
  { verifiedReference, note },
  adminUser
) => {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: {
      customerProfile: { select: { email: true, name: true } },
      payments: { orderBy: { createdAt: 'desc' } },
    },
  });

  if (!order) {
    throw new ApiError(404, 'Order not found', { code: 'ORDER_NOT_FOUND' });
  }
  if (['Cancelled', 'Returned'].includes(order.orderStatus)) {
    throw new ApiError(400, 'Cannot verify payment for a cancelled or returned order', {
      code: 'ORDER_CANCELLED',
    });
  }
  if (order.paymentStatus === 'Paid') {
    throw new ApiError(409, 'Order payment is already verified and marked as Paid', {
      code: 'ORDER_ALREADY_PAID',
    });
  }

  const upiPayment = order.payments.find((p) => p.gateway === 'upi_direct');
  if (!upiPayment) {
    throw new ApiError(400, 'No UPI payment record found on this order', {
      code: 'INVALID_PAYMENT_METHOD',
    });
  }

  const finalRef = String(verifiedReference || upiPayment.submittedReference || '')
    .trim()
    .toUpperCase();
  if (!finalRef || finalRef.length < 8) {
    throw new ApiError(
      400,
      'A submitted or verified UPI UTR reference (min 8 chars) is required to confirm payment',
      { code: 'NO_SUBMITTED_REFERENCE' }
    );
  }

  const duplicateVerified = await prisma.payment.findFirst({
    where: {
      gatewayPaymentId: finalRef,
      orderId: { not: order.id },
    },
    select: { id: true },
  });
  if (duplicateVerified) {
    throw new ApiError(
      409,
      'This UPI transaction reference is already verified on another order',
      { code: 'DUPLICATE_UPI_REFERENCE' }
    );
  }

  const verificationNote =
    note?.trim() || 'Verified manually against IDBI Bank UPI statement (primeservices@idbi)';
  const nextRawPayload = appendPaymentHistory(upiPayment.rawPayload, {
    action: 'VERIFIED',
    submittedReference: upiPayment.submittedReference || null,
    verifiedReference: finalRef,
    note: verificationNote,
    actorUserId: adminUser.id,
    actorName: adminUser.name,
  });

  await prisma.$transaction(async (tx) => {
    const guard = await tx.payment.updateMany({
      where: { id: upiPayment.id, status: { not: 'Captured' } },
      data: {
        status: 'Captured',
        gatewayPaymentId: finalRef,
        verifiedByUserId: adminUser.id,
        verifiedAt: new Date(),
        verificationNote,
        webhookVerified: false,
        rawPayload: nextRawPayload,
      },
    });
    if (guard.count === 0) {
      throw new ApiError(409, 'Payment was already verified', {
        code: 'ORDER_ALREADY_PAID',
      });
    }

    await tx.order.update({
      where: { id: order.id },
      data: {
        paymentStatus: 'Paid',
        orderStatus: order.orderStatus === 'Pending' ? 'Confirmed' : order.orderStatus,
      },
    });

    await tx.orderTimeline.create({
      data: {
        orderId: order.id,
        statusLabel: 'UPI Payment Verified & Order Confirmed',
        note: `Verified by ${adminUser.name} (UTR: ${finalRef})`,
        completed: true,
      },
    });

    if (order.userId) {
      await createNotification(
        {
          userId: order.userId,
          title: `UPI Payment Verified for #${order.orderNumber}`,
          message: `₹${Number(order.totalAmount)} received via IDBI UPI (UTR: ${finalRef}). Your order is confirmed.`,
          type: 'order',
        },
        tx
      );
    }

    await createNotification(
      {
        targetRole: 'Admin',
        title: `Order #${order.orderNumber} Confirmed`,
        message: `₹${Number(order.totalAmount)} UPI payment verified (UTR: ${finalRef}).`,
        type: 'order',
      },
      tx
    );

    await recordAuditLog(
      {
        actorUserId: adminUser.id,
        action: 'UPI_PAYMENT_VERIFIED',
        entityType: 'Order',
        entityId: order.id,
        summary: `Verified UPI payment (UTR: ${finalRef}) for order #${order.orderNumber}`,
        metadata: {
          submittedReference: upiPayment.submittedReference,
          verifiedReference: finalRef,
          amount: Number(order.totalAmount),
        },
      },
      tx
    );
  });

  await sendPaymentConfirmationEmail({
    order,
    paymentRef: finalRef,
    gatewayLabel: 'IDBI Bank UPI (Verified)',
  }).catch(() => {});

  return {
    orderId: order.id,
    orderNumber: order.orderNumber,
    paymentStatus: 'Paid',
    verifiedReference: finalRef,
  };
};

export const rejectUpiPayment = async (orderId, { reason }, adminUser) => {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: { payments: { orderBy: { createdAt: 'desc' } } },
  });

  if (!order) {
    throw new ApiError(404, 'Order not found', { code: 'ORDER_NOT_FOUND' });
  }
  if (['Cancelled', 'Returned'].includes(order.orderStatus)) {
    throw new ApiError(400, 'Cannot reject payment for a cancelled or returned order', {
      code: 'ORDER_CANCELLED',
    });
  }
  if (order.paymentStatus === 'Paid') {
    throw new ApiError(409, 'Verified Paid order cannot be rejected via payment check', {
      code: 'ORDER_ALREADY_PAID',
    });
  }

  const upiPayment = order.payments.find((p) => p.gateway === 'upi_direct');
  if (!upiPayment) {
    throw new ApiError(400, 'No UPI payment record found on this order', {
      code: 'INVALID_PAYMENT_METHOD',
    });
  }

  const rejectionReason = reason.trim();
  const nextRawPayload = appendPaymentHistory(upiPayment.rawPayload, {
    action: 'REJECTED',
    submittedReference: upiPayment.submittedReference || null,
    reason: rejectionReason,
    actorUserId: adminUser.id,
    actorName: adminUser.name,
  });

  await prisma.$transaction(async (tx) => {
    await tx.payment.update({
      where: { id: upiPayment.id },
      data: {
        status: 'Failed',
        gatewayPaymentId: null,
        verifiedByUserId: adminUser.id,
        verifiedAt: new Date(),
        verificationNote: rejectionReason,
        webhookVerified: false,
        rawPayload: nextRawPayload,
      },
    });

    await tx.order.update({
      where: { id: order.id },
      data: { paymentStatus: 'Failed' },
    });

    await tx.orderTimeline.create({
      data: {
        orderId: order.id,
        statusLabel: 'UPI Payment Verification Rejected',
        note: `${rejectionReason} (Admin: ${adminUser.name})`,
        completed: true,
      },
    });

    if (order.userId) {
      await createNotification(
        {
          userId: order.userId,
          title: `Payment Verification Update: #${order.orderNumber}`,
          message: `Submitted UPI reference could not be verified: ${rejectionReason}. Please re-submit a valid UTR in My Orders.`,
          type: 'order',
        },
        tx
      );
    }

    await recordAuditLog(
      {
        actorUserId: adminUser.id,
        action: 'UPI_PAYMENT_REJECTED',
        entityType: 'Order',
        entityId: order.id,
        summary: `Rejected UPI payment claim for order #${order.orderNumber}`,
        metadata: {
          submittedReference: upiPayment.submittedReference,
          reason: rejectionReason,
        },
      },
      tx
    );
  });

  return {
    orderId: order.id,
    orderNumber: order.orderNumber,
    paymentStatus: 'Failed',
    reason: rejectionReason,
  };
};

const generateRefundReference = () =>
  `RFND-${Date.now().toString().slice(-6)}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

export const createOrderRefund = async (
  orderId,
  { amount, reason, channel, gatewayRefundId = null },
  actorUser
) => {
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    include: {
      customerProfile: { select: { email: true, name: true } },
      payments: { where: { status: 'Captured' }, take: 1 },
      refunds: { where: { status: { not: 'Failed' } } },
    },
  });

  if (!order) {
    throw new ApiError(404, 'Order not found', { code: 'ORDER_NOT_FOUND' });
  }

  const captured = order.payments[0];
  if (!captured && order.paymentStatus !== 'Paid') {
    throw new ApiError(400, 'No captured payment eligible for refund on this order', {
      code: 'NO_CAPTURED_PAYMENT',
    });
  }

  const alreadyRefunded = order.refunds.reduce((sum, r) => sum + Number(r.amount), 0);
  const maxRefundable = roundCurrency(Number(order.totalAmount) - alreadyRefunded);
  const refundAmount = amount !== undefined ? roundCurrency(amount) : maxRefundable;

  if (refundAmount <= 0 || refundAmount > maxRefundable) {
    throw new ApiError(
      400,
      `Refund amount ₹${refundAmount} exceeds remaining refundable balance ₹${maxRefundable}`,
      { code: 'INVALID_REFUND_AMOUNT' }
    );
  }

  const isExternalGateway =
    captured && ['razorpay', 'stripe', 'upi_direct'].includes(captured.gateway);
  const isConfirmed = !isExternalGateway || Boolean(gatewayRefundId);

  const refund = await prisma.$transaction(async (tx) => {
    const created = await tx.refund.create({
      data: {
        orderId: order.id,
        paymentId: captured?.id || null,
        refundReference: generateRefundReference(),
        gatewayRefundId: gatewayRefundId || null,
        amount: refundAmount,
        channel: channel || order.paymentMethod || 'Source Payment',
        reason: reason || 'Admin initiated refund',
        status: isConfirmed ? 'Processed' : 'Initiated',
        processedAt: isConfirmed ? new Date() : null,
      },
    });

    if (alreadyRefunded + refundAmount >= Number(order.totalAmount)) {
      await tx.order.update({
        where: { id: order.id },
        data: { paymentStatus: isConfirmed ? 'Refund_Processed' : 'Refunded' },
      });
    }

    await recordAuditLog(
      {
        actorUserId: actorUser.id,
        action: isConfirmed ? 'REFUND_PROCESSED' : 'REFUND_INITIATED',
        entityType: 'Refund',
        entityId: created.id,
        summary: `${isConfirmed ? 'Processed' : 'Initiated'} ₹${refundAmount} refund for order #${order.orderNumber}`,
      },
      tx
    );

    return created;
  });

  const formattedRefund = { ...refund, amount: Number(refund.amount) };
  if (formattedRefund.status === 'Processed') {
    await sendRefundCompletedEmail({ order, refund: formattedRefund }).catch(() => {});
  }
  return formattedRefund;
};
