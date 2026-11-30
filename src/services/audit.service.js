import { prisma } from '../config/database.js';
import { buildPaginationMeta, parsePagination } from '../utils/pagination.js';

export const recordAuditLog = async (
  { actorUserId = null, action, entityType, entityId = null, summary, metadata = null },
  txClient = prisma
) => {
  return txClient.auditLog.create({
    data: {
      actorUserId,
      action,
      entityType,
      entityId,
      summary,
      ...(metadata !== null && metadata !== undefined ? { metadata } : {}),
    },
  });
};

export const listAuditLogs = async (query = {}) => {
  const { page, limit, skip } = parsePagination(query, { page: 1, limit: 25, maxLimit: 100 });
  const where = {};

  if (query.action) where.action = query.action;
  if (query.entityType) where.entityType = query.entityType;
  if (query.actorUserId) where.actorUserId = query.actorUserId;

  const [total, logs] = await Promise.all([
    prisma.auditLog.count({ where }),
    prisma.auditLog.findMany({
      where,
      include: {
        actor: {
          select: { id: true, name: true, email: true, role: true },
        },
      },
      orderBy: { createdAt: 'desc' },
      skip,
      take: limit,
    }),
  ]);

  return {
    logs,
    meta: buildPaginationMeta({ page, limit, total }),
  };
};
