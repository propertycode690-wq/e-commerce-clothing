import { prisma } from '../config/database.js';
import { ApiError } from '../utils/ApiError.js';
import { comparePassword, hashPassword } from '../utils/password.js';
import { serializeUser } from './auth.service.js';

export const getOwnProfile = async (userId) => {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: {
      customerProfile: true,
      wallet: {
        select: {
          balance: true,
          rewardPoints: true,
        },
      },
    },
  });

  if (!user) {
    throw new ApiError(404, 'User not found', { code: 'USER_NOT_FOUND' });
  }

  return serializeUser(user, {
    customerProfile: user.customerProfile || null,
    walletBalance: user.wallet ? Number(user.wallet.balance) : 0,
    rewardPoints: user.wallet ? user.wallet.rewardPoints : 0,
  });
};

export const updateOwnProfile = async (userId, updates) => {
  const updated = await prisma.user.update({
    where: { id: userId },
    data: {
      ...(updates.name !== undefined ? { name: updates.name } : {}),
      ...(updates.phone !== undefined ? { phone: updates.phone } : {}),
      ...(updates.avatarUrl !== undefined ? { avatarUrl: updates.avatarUrl } : {}),
      ...(updates.genderPreference !== undefined
        ? { genderPreference: updates.genderPreference }
        : {}),
      ...(updates.birthday !== undefined ? { birthday: updates.birthday } : {}),
    },
  });

  return serializeUser(updated);
};

export const changeOwnPassword = async (userId, { currentPassword, newPassword }) => {
  const user = await prisma.user.findUnique({
    where: { id: userId },
  });

  if (!user) {
    throw new ApiError(404, 'User not found', { code: 'USER_NOT_FOUND' });
  }

  const isMatch = await comparePassword(currentPassword, user.passwordHash);
  if (!isMatch) {
    throw new ApiError(400, 'Current password is incorrect', {
      code: 'INVALID_CURRENT_PASSWORD',
    });
  }

  const nextHash = await hashPassword(newPassword);

  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: userId },
      data: { passwordHash: nextHash },
    });

    await tx.refreshToken.updateMany({
      where: {
        userId,
        revokedAt: null,
      },
      data: { revokedAt: new Date() },
    });
  });
};

export const listOwnAddresses = async (userId) =>
  prisma.address.findMany({
    where: { userId },
    orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }],
  });

export const createOwnAddress = async (userId, payload) =>
  prisma.$transaction(async (tx) => {
    if (payload.isDefault) {
      await tx.address.updateMany({
        where: { userId, isDefault: true },
        data: { isDefault: false },
      });
    }

    return tx.address.create({
      data: {
        ...payload,
        userId,
      },
    });
  });

export const updateOwnAddress = async (userId, addressId, payload) => {
  const existing = await prisma.address.findFirst({
    where: { id: addressId, userId },
  });

  if (!existing) {
    throw new ApiError(404, 'Address not found', { code: 'ADDRESS_NOT_FOUND' });
  }

  return prisma.$transaction(async (tx) => {
    if (payload.isDefault) {
      await tx.address.updateMany({
        where: { userId, isDefault: true },
        data: { isDefault: false },
      });
    }

    return tx.address.update({
      where: { id: addressId },
      data: payload,
    });
  });
};

export const deleteOwnAddress = async (userId, addressId) => {
  const existing = await prisma.address.findFirst({
    where: { id: addressId, userId },
  });

  if (!existing) {
    throw new ApiError(404, 'Address not found', { code: 'ADDRESS_NOT_FOUND' });
  }

  await prisma.address.delete({
    where: { id: addressId },
  });
};

export const setOwnDefaultAddress = async (userId, addressId) => {
  const existing = await prisma.address.findFirst({
    where: { id: addressId, userId },
  });

  if (!existing) {
    throw new ApiError(404, 'Address not found', { code: 'ADDRESS_NOT_FOUND' });
  }

  return prisma.$transaction(async (tx) => {
    await tx.address.updateMany({
      where: { userId, isDefault: true },
      data: { isDefault: false },
    });

    return tx.address.update({
      where: { id: addressId },
      data: { isDefault: true },
    });
  });
};
