import { prisma } from '../config/database.js';
import { ApiError } from '../utils/ApiError.js';
import { buildPaginationMeta, parsePagination } from '../utils/pagination.js';

export const createNotification = async (
  { userId = null, targetRole = null, title, message, type = 'system' },
  txClient = prisma
) => {
  return txClient.notification.create({
    data: {
      userId,
      targetRole,
      title,
      message,
      type,
    },
  });
};

const buildUserNotificationWhere = (user, query = {}) => {
  const ownershipOr = [{ userId: user.id }];
  if (user.role) {
    ownershipOr.push({ userId: null, targetRole: user.role });
  }

  const where = {
    OR: ownershipOr,
  };

  if (query.type) {
    where.type = query.type;
  }
  if (query.unreadOnly === 'true' || query.unreadOnly === true) {
    where.isRead = false;
  }

  return where;
};

export const listUserNotifications = async (user, query = {}) => {
  const { page, limit, skip } = parsePagination(query, { page: 1, limit: 20, maxLimit: 100 });
  const where = buildUserNotificationWhere(user, query);
  const unreadWhere = buildUserNotificationWhere(user, { unreadOnly: true });

  const [total, unreadCount, notifications] = await Promise.all([
    prisma.notification.count({ where }),
    prisma.notification.count({ where: unreadWhere }),
    prisma.notification.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip,
      take: limit,
    }),
  ]);

  return {
    notifications,
    unreadCount,
    meta: buildPaginationMeta({ page, limit, total }),
  };
};

export const markNotificationRead = async (user, notificationId) => {
  const existing = await prisma.notification.findFirst({
    where: {
      id: notificationId,
      OR: [
        { userId: user.id },
        { userId: null, targetRole: user.role },
      ],
    },
  });

  if (!existing) {
    throw new ApiError(404, 'Notification not found', { code: 'NOTIFICATION_NOT_FOUND' });
  }

  return prisma.notification.update({
    where: { id: existing.id },
    data: { isRead: true },
  });
};

export const markAllNotificationsRead = async (user) => {
  const result = await prisma.notification.updateMany({
    where: {
      isRead: false,
      OR: [
        { userId: user.id },
        { userId: null, targetRole: user.role },
      ],
    },
    data: { isRead: true },
  });

  return { updatedCount: result.count };
};
