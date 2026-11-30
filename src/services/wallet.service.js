import { prisma } from '../config/database.js';
import { ApiError } from '../utils/ApiError.js';
import { roundCurrency } from '../utils/formatters.js';

export const getWalletForUser = async (userId) => {
  let wallet = await prisma.wallet.findUnique({
    where: { userId },
    include: {
      transactions: {
        orderBy: { createdAt: 'desc' },
        take: 30,
      },
    },
  });

  if (!wallet) {
    wallet = await prisma.wallet.create({
      data: { userId, balance: 0, rewardPoints: 0 },
      include: { transactions: [] },
    });
  }

  return {
    id: wallet.id,
    balance: Number(wallet.balance),
    rewardPoints: wallet.rewardPoints,
    transactions: wallet.transactions.map((t) => ({
      ...t,
      amount: Number(t.amount),
    })),
  };
};

export const applyWalletMutation = async (
  { userId, type, amount, pointsDelta = 0, reason, referenceOrderId = null },
  txClient = null
) => {
  const numericAmount = roundCurrency(amount);
  if (numericAmount <= 0) {
    throw new ApiError(422, 'Wallet transaction amount must be positive', {
      code: 'VALIDATION_ERROR',
    });
  }

  const run = async (tx) => {
    let wallet = await tx.wallet.findUnique({ where: { userId } });
    if (!wallet) {
      wallet = await tx.wallet.create({
        data: { userId, balance: 0, rewardPoints: 0 },
      });
    }

    if (type === 'Debit') {
      const updated = await tx.wallet.updateMany({
        where: { id: wallet.id, balance: { gte: numericAmount } },
        data: {
          balance: { decrement: numericAmount },
          ...(pointsDelta ? { rewardPoints: { increment: pointsDelta } } : {}),
        },
      });
      if (updated.count === 0) {
        throw new ApiError(409, 'Insufficient boutique wallet balance', {
          code: 'INSUFFICIENT_WALLET_BALANCE',
        });
      }
    } else {
      await tx.wallet.update({
        where: { id: wallet.id },
        data: {
          balance: { increment: numericAmount },
          ...(pointsDelta ? { rewardPoints: { increment: pointsDelta } } : {}),
        },
      });
    }

    return tx.walletTransaction.create({
      data: {
        walletId: wallet.id,
        referenceOrderId,
        type,
        amount: numericAmount,
        pointsDelta,
        reason,
      },
    });
  };

  if (txClient) return run(txClient);
  return prisma.$transaction(run);
};

export const listSavedPaymentMethods = async (userId) =>
  prisma.savedPaymentMethod.findMany({
    where: { userId },
    orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }],
  });

export const addSavedPaymentMethod = async (userId, input) =>
  prisma.$transaction(async (tx) => {
    if (input.isDefault) {
      await tx.savedPaymentMethod.updateMany({
        where: { userId, isDefault: true },
        data: { isDefault: false },
      });
    }

    return tx.savedPaymentMethod.create({
      data: {
        userId,
        type: input.type,
        providerOrBank: input.providerOrBank,
        upiHandle: input.type === 'UPI' ? input.upiHandle || null : null,
        cardLast4: input.type === 'Card' ? input.cardLast4 || null : null,
        cardNetwork: input.type === 'Card' ? input.cardNetwork || null : null,
        cardExpiry: input.type === 'Card' ? input.cardExpiry || null : null,
        gatewayToken: input.gatewayToken || null,
        isDefault: Boolean(input.isDefault),
      },
    });
  });

export const setDefaultSavedPaymentMethod = async (userId, methodId) => {
  const existing = await prisma.savedPaymentMethod.findFirst({
    where: { id: methodId, userId },
  });
  if (!existing) {
    throw new ApiError(404, 'Saved payment method not found', {
      code: 'PAYMENT_METHOD_NOT_FOUND',
    });
  }

  return prisma.$transaction(async (tx) => {
    await tx.savedPaymentMethod.updateMany({
      where: { userId, isDefault: true },
      data: { isDefault: false },
    });

    return tx.savedPaymentMethod.update({
      where: { id: methodId },
      data: { isDefault: true },
    });
  });
};

export const deleteSavedPaymentMethod = async (userId, methodId) => {
  const deleted = await prisma.savedPaymentMethod.deleteMany({
    where: { id: methodId, userId },
  });
  if (deleted.count === 0) {
    throw new ApiError(404, 'Saved payment method not found', {
      code: 'PAYMENT_METHOD_NOT_FOUND',
    });
  }
};
