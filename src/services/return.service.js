import crypto from 'node:crypto';
import { prisma } from '../config/database.js';
import { ApiError } from '../utils/ApiError.js';
import { INTERNAL_ROLES, ROLES } from '../utils/constants.js';
import { roundCurrency } from '../utils/formatters.js';
import { buildPaginationMeta, parsePagination } from '../utils/pagination.js';
import { recordAuditLog } from './audit.service.js';
import { applyStockAdjustment } from './inventory.service.js';
import { sendReturnUpdateEmail } from './email.service.js';
import { createNotification } from './notification.service.js';

const generateRefundReference = () =>
  `RFND-${Date.now().toString().slice(-6)}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

const RETURN_INCLUDE = {
  order: {
    select: {
      id: true,
      orderNumber: true,
      totalAmount: true,
      paymentStatus: true,
      orderStatus: true,
      paymentMethod: true,
      customerProfile: { select: { name: true, email: true } },
    },
  },
  orderItem: true,
  refunds: true,
};

const formatReturn = (ret) => ({
  id: ret.id,
  returnNumber: ret.returnNumber,
  orderId: ret.orderId,
  orderNumber: ret.order?.orderNumber || '',
  orderItemId: ret.orderItemId,
  userId: ret.userId,
  customerName: ret.order?.customerProfile?.name || '',
  customerEmail: ret.order?.customerProfile?.email || '',
  requestType: ret.requestType,
  quantity: ret.quantity ?? 1,
  item: ret.itemSummary,
  itemSummary: ret.itemSummary,
  reason: ret.reason,
  amount: Number(ret.amount),
  status: ret.status === 'In_Transit' ? 'In Transit' : ret.status,
  courier: ret.courier || '',
  pickupAwb: ret.pickupAwb || null,
  requestedAt: ret.requestedAt,
  resolvedAt: ret.resolvedAt,
  refunds: (ret.refunds || []).map((r) => ({ ...r, amount: Number(r.amount) })),
});

export const createReturnRequest = async (user, input) => {
  const orderPrecheck = await prisma.order.findUnique({
    where: { id: input.orderId },
    include: { items: true },
  });

  if (!orderPrecheck) {
    throw new ApiError(404, 'Order not found', { code: 'ORDER_NOT_FOUND' });
  }

  if (orderPrecheck.userId !== user.id && !INTERNAL_ROLES.includes(user.role)) {
    throw new ApiError(403, 'You can only request returns for your own orders', {
      code: 'FORBIDDEN',
    });
  }

  if (orderPrecheck.orderStatus !== 'Delivered') {
    throw new ApiError(400, 'Returns are allowed only for delivered orders', {
      code: 'RETURN_NOT_ELIGIBLE',
    });
  }

  const daysSinceOrder =
    (Date.now() - new Date(orderPrecheck.createdAt).getTime()) / (1000 * 60 * 60 * 24);
  if (daysSinceOrder > 30) {
    throw new ApiError(400, 'Return window has expired for this order', {
      code: 'RETURN_WINDOW_EXPIRED',
    });
  }

  const created = await prisma.$transaction(async (tx) => {
    // Lock parent order row so simultaneous return requests cannot over-allocate quantity
    await tx.$executeRaw`SELECT id FROM orders WHERE id = ${input.orderId} FOR UPDATE`;

    const order = await tx.order.findUnique({
      where: { id: input.orderId },
      include: { items: true },
    });

    let orderItem = null;
    if (input.orderItemId) {
      orderItem = order.items.find((it) => it.id === input.orderItemId);
      if (!orderItem) {
        throw new ApiError(404, 'Referenced order item not found', {
          code: 'ORDER_ITEM_NOT_FOUND',
        });
      }
    } else {
      orderItem = order.items[0] || null;
    }

    const existingReturns = await tx.returnRequest.findMany({
      where: {
        orderId: order.id,
        ...(orderItem ? { orderItemId: orderItem.id } : {}),
        status: { in: ['Requested', 'Approved', 'In_Transit', 'Completed'] },
      },
      select: { id: true, quantity: true, status: true, amount: true },
    });

    const activeDuplicate = existingReturns.find((r) =>
      ['Requested', 'Approved', 'In_Transit'].includes(r.status)
    );
    if (activeDuplicate) {
      throw new ApiError(409, 'An active return request already exists for this item', {
        code: 'DUPLICATE_RETURN_REQUEST',
      });
    }

    const originalOrderedQty = orderItem
      ? orderItem.quantity
      : order.items.reduce((sum, it) => sum + it.quantity, 0);
    const previouslyCompletedQty = existingReturns
      .filter((r) => r.status === 'Completed')
      .reduce((sum, r) => sum + (Number(r.quantity) || 1), 0);
    const reservedActiveQty = existingReturns
      .filter((r) => ['Requested', 'Approved', 'In_Transit'].includes(r.status))
      .reduce((sum, r) => sum + (Number(r.quantity) || 1), 0);

    const remainingReturnableQty = Math.max(
      0,
      originalOrderedQty - previouslyCompletedQty - reservedActiveQty
    );

    if (remainingReturnableQty <= 0) {
      throw new ApiError(
        409,
        'No returnable quantity remains for this item (all purchased units returned)',
        { code: 'RETURN_QUANTITY_EXHAUSTED' }
      );
    }

    const reqQty = Number(input.quantity) || 1;
    if (!Number.isInteger(reqQty) || reqQty <= 0) {
      throw new ApiError(422, 'Return quantity must be a positive integer', {
        code: 'INVALID_RETURN_QUANTITY',
      });
    }

    if (reqQty > remainingReturnableQty) {
      throw new ApiError(
        422,
        `Return quantity (${reqQty}) exceeds remaining returnable quantity (${remainingReturnableQty})`,
        { code: 'INVALID_RETURN_QUANTITY' }
      );
    }

    // Authoritative refund amount derived from order item unit price & remaining order balance
    const allNonRejectedOrderReturns = await tx.returnRequest.findMany({
      where: {
        orderId: order.id,
        status: { in: ['Requested', 'Approved', 'In_Transit', 'Completed'] },
      },
      select: { amount: true },
    });
    const priorAllocatedAmount = allNonRejectedOrderReturns.reduce(
      (sum, r) => sum + Number(r.amount),
      0
    );
    const remainingOrderCap = Math.max(
      0,
      roundCurrency(Number(order.totalAmount) - priorAllocatedAmount)
    );
    const baseRefundableAmount = orderItem
      ? roundCurrency(Number(orderItem.unitPrice) * reqQty)
      : Number(order.totalAmount);
    const safeReturnAmount = Math.min(baseRefundableAmount, remainingOrderCap);

    const returnNumber = `RMA-${Date.now().toString().slice(-5)}${Math.floor(10 + Math.random() * 89)}`;

    const row = await tx.returnRequest.create({
      data: {
        returnNumber,
        orderId: order.id,
        orderItemId: orderItem?.id || null,
        userId: order.userId || user.id,
        requestType: input.requestType === 'Exchange' ? 'Exchange' : 'Return',
        quantity: reqQty,
        itemSummary:
          input.itemSummary ||
          (orderItem
            ? `${orderItem.productName}${orderItem.size ? ` (Size ${orderItem.size})` : ''} x${reqQty}`
            : `Order #${order.orderNumber}`),
        reason: input.reason.trim(),
        amount: safeReturnAmount,
        status: 'Requested',
      },
      include: RETURN_INCLUDE,
    });

    await createNotification(
      {
        targetRole: ROLES.ADMIN,
        title: `Return Request ${returnNumber}`,
        message: `${input.requestType || 'Return'} (${reqQty} unit) requested for order #${order.orderNumber}.`,
        type: 'order',
      },
      tx
    );

    return row;
  });

  return formatReturn(created);
};

export const listReturns = async (query = {}, user) => {
  const { page, limit, skip } = parsePagination(query, { page: 1, limit: 25, maxLimit: 100 });
  const isInternal = INTERNAL_ROLES.includes(user.role);
  const where = {};

  if (!isInternal) {
    where.userId = user.id;
  }
  if (query.status && query.status !== 'All') {
    where.status = query.status === 'In Transit' ? 'In_Transit' : query.status;
  }

  const [total, list] = await Promise.all([
    prisma.returnRequest.count({ where }),
    prisma.returnRequest.findMany({
      where,
      include: RETURN_INCLUDE,
      orderBy: { requestedAt: 'desc' },
      skip,
      take: limit,
    }),
  ]);

  return {
    returns: list.map(formatReturn),
    meta: buildPaginationMeta({ page, limit, total }),
  };
};

export const updateReturnStatus = async (id, input, actorUser) => {
  const ret = await prisma.returnRequest.findUnique({
    where: { id },
    include: {
      order: { include: { items: true, payments: true, refunds: true } },
      orderItem: true,
      refunds: true,
    },
  });

  if (!ret) {
    throw new ApiError(404, 'Return request not found', { code: 'RETURN_NOT_FOUND' });
  }

  const nextStatus = input.status === 'In Transit' ? 'In_Transit' : input.status;
  if (ret.status === 'Completed' || ret.status === 'Rejected') {
    throw new ApiError(400, `Return request is already ${ret.status}`, {
      code: 'RETURN_FINALIZED',
    });
  }

  const updated = await prisma.$transaction(async (tx) => {
    const res = await tx.returnRequest.update({
      where: { id },
      data: {
        status: nextStatus,
        ...(input.courier !== undefined ? { courier: input.courier } : {}),
        ...(input.pickupAwb !== undefined ? { pickupAwb: input.pickupAwb } : {}),
        ...(nextStatus === 'Completed' || nextStatus === 'Rejected'
          ? { resolvedAt: new Date() }
          : {}),
      },
      include: RETURN_INCLUDE,
    });

    if (nextStatus === 'Completed') {
      await tx.$executeRaw`SELECT id FROM orders WHERE id = ${ret.orderId} FOR UPDATE`;

      // Restock returned quantity only once for this return
      const priorReturnRestock = await tx.inventoryMovement.count({
        where: { orderId: ret.orderId, reference: ret.returnNumber, movementType: 'Return_Restock' },
      });

      if (priorReturnRestock === 0) {
        if (ret.orderItem) {
          const restockQty = Math.min(Number(ret.quantity) || 1, ret.orderItem.quantity);
          await applyStockAdjustment(
            {
              productId: ret.orderItem.productId,
              variantId: ret.orderItem.variantId,
              orderId: ret.orderId,
              quantityDelta: restockQty,
              movementType: 'Return_Restock',
              reference: ret.returnNumber,
              note: `Restocked ${restockQty} unit(s) after completion of ${ret.returnNumber}`,
            },
            null,
            tx
          );
        } else {
          for (const item of ret.order.items) {
            await applyStockAdjustment(
              {
                productId: item.productId,
                variantId: item.variantId,
                orderId: ret.orderId,
                quantityDelta: item.quantity,
                movementType: 'Return_Restock',
                reference: ret.returnNumber,
                note: `Restocked after completion of ${ret.returnNumber}`,
              },
              null,
              tx
            );
          }
        }
      }

      const [completedReturns, allOrderItems] = await Promise.all([
        tx.returnRequest.findMany({
          where: { orderId: ret.orderId, status: 'Completed' },
          select: { quantity: true },
        }),
        tx.orderItem.findMany({
          where: { orderId: ret.orderId },
          select: { quantity: true },
        }),
      ]);
      const totalReturnedUnits = completedReturns.reduce(
        (sum, row) => sum + (Number(row.quantity) || 1),
        0
      );
      const totalOrderedUnits = allOrderItems.reduce((sum, row) => sum + row.quantity, 0);

      if (totalOrderedUnits > 0 && totalReturnedUnits >= totalOrderedUnits) {
        await tx.order.update({
          where: { id: ret.orderId },
          data: { orderStatus: 'Returned', fulfillmentStatus: 'Returned' },
        });
      }

      if (input.initiateRefund && ret.refunds.length === 0 && ret.order.paymentStatus === 'Paid') {
        const orderRefunds = await tx.refund.findMany({
          where: { orderId: ret.orderId, status: { not: 'Failed' } },
          select: { amount: true },
        });
        const alreadyRefunded = orderRefunds.reduce((s, r) => s + Number(r.amount), 0);
        const maxRefundable = roundCurrency(Number(ret.order.totalAmount) - alreadyRefunded);
        const refundAmt = Math.min(Number(ret.amount), maxRefundable);
        const primaryPayment = ret.order.payments[0];
        const isExternalGateway =
          primaryPayment &&
          ['razorpay', 'stripe', 'upi_direct'].includes(primaryPayment.gateway);

        if (refundAmt > 0) {
          await tx.refund.create({
            data: {
              orderId: ret.orderId,
              paymentId: primaryPayment?.id || null,
              returnId: ret.id,
              refundReference: generateRefundReference(),
              amount: refundAmt,
              channel: ret.order.paymentMethod || 'Source Payment',
              reason: `Return ${ret.returnNumber} completed`,
              status: isExternalGateway ? 'Initiated' : 'Processed',
              processedAt: isExternalGateway ? null : new Date(),
            },
          });
        }
      }
    }

    if (ret.userId) {
      await createNotification(
        {
          userId: ret.userId,
          title: `Return ${ret.returnNumber} Updated`,
          message: `Your return request status is now ${nextStatus === 'In_Transit' ? 'In Transit' : nextStatus}.`,
          type: 'order',
        },
        tx
      );
    }

    await recordAuditLog(
      {
        actorUserId: actorUser.id,
        action: 'RETURN_STATUS_UPDATED',
        entityType: 'ReturnRequest',
        entityId: id,
        summary: `Updated return ${ret.returnNumber} to ${nextStatus}`,
      },
      tx
    );

    return tx.returnRequest.findUnique({ where: { id }, include: RETURN_INCLUDE });
  });

  const formattedRet = formatReturn(updated);
  const createdRefund = formattedRet.refunds?.[0] || null;
  await sendReturnUpdateEmail({
    returnRequest: formattedRet,
    refund: createdRefund,
    eventType: nextStatus,
  }).catch(() => {});

  return formattedRet;
};
