import { prisma } from '../config/database.js';
import { ApiError } from '../utils/ApiError.js';
import { ROLES } from '../utils/constants.js';
import { buildPaginationMeta, parsePagination } from '../utils/pagination.js';
import { hashPassword } from '../utils/password.js';

const SAFE_USER_SELECT = {
  id: true,
  name: true,
  email: true,
  phone: true,
  role: true,
  department: true,
  avatarUrl: true,
  status: true,
  createdAt: true,
  updatedAt: true,
};

const ALLOWED_SORT_FIELDS = new Set([
  'createdAt',
  'name',
  'email',
  'role',
  'status',
]);

export const listAdminUsers = async (query = {}) => {
  const { page, limit, skip } = parsePagination(query, { page: 1, limit: 20, maxLimit: 100 });
  const where = {};

  if (query.role) {
    where.role = query.role;
  }
  if (query.status) {
    where.status = query.status;
  }
  if (query.search) {
    where.OR = [
      { name: { contains: query.search } },
      { email: { contains: query.search } },
    ];
  }

  const sortBy = ALLOWED_SORT_FIELDS.has(query.sortBy) ? query.sortBy : 'createdAt';
  const sortOrder = query.sortOrder === 'asc' ? 'asc' : 'desc';

  const [total, users] = await Promise.all([
    prisma.user.count({ where }),
    prisma.user.findMany({
      where,
      select: SAFE_USER_SELECT,
      orderBy: { [sortBy]: sortOrder },
      skip,
      take: limit,
    }),
  ]);

  return {
    users,
    meta: buildPaginationMeta({ page, limit, total }),
  };
};

export const createAdminUser = async (input) => {
  const email = input.email.trim().toLowerCase();

  const existing = await prisma.user.findUnique({
    where: { email },
    select: { id: true },
  });

  if (existing) {
    throw new ApiError(409, 'A user with this email already exists', {
      code: 'EMAIL_EXISTS',
    });
  }

  const passwordHash = await hashPassword(input.password);

  const createdUser = await prisma.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: {
        name: input.name.trim(),
        email,
        passwordHash,
        role: input.role,
        status: input.status || 'Active',
        phone: input.phone || null,
        department: input.department || null,
      },
      select: SAFE_USER_SELECT,
    });

    if (user.role === ROLES.CUSTOMER) {
      await tx.customerProfile.upsert({
        where: { email },
        update: {
          userId: user.id,
          name: user.name,
          phone: user.phone,
        },
        create: {
          userId: user.id,
          name: user.name,
          email,
          phone: user.phone,
          segment: 'New',
        },
      });

      await tx.wallet.create({
        data: {
          userId: user.id,
          balance: 0.0,
          rewardPoints: 0,
        },
      });

      await tx.wishlist.create({
        data: { userId: user.id },
      });

      await tx.cart.create({
        data: { userId: user.id },
      });
    }

    return user;
  });

  return createdUser;
};

export const updateUserRoleAndStatus = async (targetUserId, updates, actorUser) => {
  const existing = await prisma.user.findUnique({
    where: { id: targetUserId },
    select: SAFE_USER_SELECT,
  });

  if (!existing) {
    throw new ApiError(404, 'User not found', { code: 'USER_NOT_FOUND' });
  }

  const nextRole = updates.role ?? existing.role;
  const nextStatus = updates.status ?? existing.status;

  if (
    targetUserId === actorUser.id &&
    (nextRole !== ROLES.ADMIN || nextStatus !== 'Active')
  ) {
    throw new ApiError(
      400,
      'Administrators cannot demote or deactivate their own active Admin account',
      { code: 'SELF_LOCKOUT_PREVENTED' }
    );
  }

  const wasActiveAdmin =
    existing.role === ROLES.ADMIN && existing.status === 'Active';
  const remainsActiveAdmin =
    nextRole === ROLES.ADMIN && nextStatus === 'Active';

  if (wasActiveAdmin && !remainsActiveAdmin) {
    const activeAdminCount = await prisma.user.count({
      where: {
        role: ROLES.ADMIN,
        status: 'Active',
      },
    });

    if (activeAdminCount <= 1) {
      throw new ApiError(
        400,
        'Cannot demote or deactivate the last active Admin',
        { code: 'LAST_ADMIN_PROTECTED' }
      );
    }
  }

  const updatedUser = await prisma.$transaction(async (tx) => {
    const user = await tx.user.update({
      where: { id: targetUserId },
      data: {
        ...(updates.role !== undefined ? { role: updates.role } : {}),
        ...(updates.status !== undefined ? { status: updates.status } : {}),
        ...(updates.department !== undefined ? { department: updates.department || null } : {}),
      },
      select: SAFE_USER_SELECT,
    });

    if (nextStatus !== 'Active') {
      await tx.refreshToken.updateMany({
        where: {
          userId: targetUserId,
          revokedAt: null,
        },
        data: { revokedAt: new Date() },
      });
    }

    return user;
  });

  return updatedUser;
};

export const deleteAdminUser = async (targetUserId, actorUser) => {
  if (targetUserId === actorUser.id) {
    throw new ApiError(400, 'You cannot delete your own account', {
      code: 'SELF_DELETE_PREVENTED',
    });
  }

  const existing = await prisma.user.findUnique({
    where: { id: targetUserId },
    select: { id: true, role: true, status: true },
  });

  if (!existing) {
    throw new ApiError(404, 'User not found', { code: 'USER_NOT_FOUND' });
  }

  if (existing.role === ROLES.ADMIN && existing.status === 'Active') {
    const activeAdminCount = await prisma.user.count({
      where: {
        role: ROLES.ADMIN,
        status: 'Active',
      },
    });

    if (activeAdminCount <= 1) {
      throw new ApiError(400, 'Cannot delete the last active Admin', {
        code: 'LAST_ADMIN_PROTECTED',
      });
    }
  }

  await prisma.user.delete({
    where: { id: targetUserId },
  });
};
