import { prisma } from '../config/database.js';
import { ApiError } from '../utils/ApiError.js';
import { INTERNAL_ROLES, ROLES } from '../utils/constants.js';
import { buildPaginationMeta, parsePagination } from '../utils/pagination.js';
import { createNotification } from './notification.service.js';

const TICKET_INCLUDE = {
  user: { select: { id: true, name: true, email: true } },
  order: { select: { id: true, orderNumber: true, orderStatus: true } },
  messages: { orderBy: { createdAt: 'asc' } },
};

const generateTicketNumber = () =>
  `TKT-${Date.now().toString().slice(-5)}${Math.floor(10 + Math.random() * 89)}`;

export const submitContactRequest = async (input, user = null) => {
  const ticketNumber = generateTicketNumber();

  const ticket = await prisma.supportTicket.create({
    data: {
      ticketNumber,
      userId: user?.id || null,
      orderId: input.orderId || null,
      customerEmail: (input.email || user?.email || '').trim().toLowerCase() || null,
      subject: input.subject?.trim() || 'Boutique Concierge Inquiry',
      priority: input.priority || 'Medium',
      status: 'Open',
      messages: {
        create: {
          senderType: 'user',
          senderName: input.name?.trim() || user?.name || 'Guest Visitor',
          message: input.message.trim(),
        },
      },
    },
    include: TICKET_INCLUDE,
  });

  await createNotification({
    targetRole: ROLES.ADMIN,
    title: `Support Ticket ${ticket.ticketNumber}`,
    message: `${ticket.subject} (${ticket.priority}) received from ${input.name?.trim() || user?.name || input.email || 'Guest'}.`,
    type: 'system',
  }).catch(() => {});

  return ticket;
};

export const subscribeNewsletter = async (email) => {
  const normalized = email.trim().toLowerCase();

  const existing = await prisma.newsletterSubscriber.findUnique({
    where: { email: normalized },
  });

  if (existing && existing.isActive) {
    throw new ApiError(409, 'This email is already subscribed to the newsletter', {
      code: 'ALREADY_SUBSCRIBED',
    });
  }

  if (existing) {
    return prisma.newsletterSubscriber.update({
      where: { id: existing.id },
      data: { isActive: true },
    });
  }

  return prisma.newsletterSubscriber.create({
    data: {
      email: normalized,
      welcomeCouponCode: 'WELCOME10',
      isActive: true,
    },
  });
};

export const listTickets = async (user, query = {}) => {
  const { page, limit, skip } = parsePagination(query, { page: 1, limit: 20, maxLimit: 100 });
  const isInternal = INTERNAL_ROLES.includes(user.role);
  const where = {};

  if (!isInternal) {
    where.userId = user.id;
  }
  if (query.status) {
    where.status = query.status;
  }
  if (query.priority) {
    where.priority = query.priority;
  }

  const [total, tickets] = await Promise.all([
    prisma.supportTicket.count({ where }),
    prisma.supportTicket.findMany({
      where,
      include: TICKET_INCLUDE,
      orderBy: { updatedAt: 'desc' },
      skip,
      take: limit,
    }),
  ]);

  return {
    tickets,
    meta: buildPaginationMeta({ page, limit, total }),
  };
};

export const getTicketById = async (ticketId, user) => {
  const ticket = await prisma.supportTicket.findUnique({
    where: { id: ticketId },
    include: TICKET_INCLUDE,
  });

  if (!ticket) {
    throw new ApiError(404, 'Support ticket not found', { code: 'TICKET_NOT_FOUND' });
  }

  if (!INTERNAL_ROLES.includes(user.role) && ticket.userId !== user.id) {
    throw new ApiError(403, 'You do not have access to this support ticket', {
      code: 'FORBIDDEN',
    });
  }

  return ticket;
};

export const addTicketMessage = async (ticketId, user, messageText) => {
  const ticket = await getTicketById(ticketId, user);
  const isInternal = INTERNAL_ROLES.includes(user.role);

  const message = await prisma.supportMessage.create({
    data: {
      ticketId: ticket.id,
      senderType: isInternal ? 'agent' : 'user',
      senderName: user.name,
      message: messageText.trim(),
    },
  });

  await prisma.supportTicket.update({
    where: { id: ticket.id },
    data: {
      status: isInternal && ticket.status === 'Open' ? 'In_Progress' : ticket.status,
    },
  });

  if (isInternal && ticket.userId) {
    await createNotification({
      userId: ticket.userId,
      title: `Support Reply: ${ticket.ticketNumber}`,
      message: `Our concierge replied to "${ticket.subject}".`,
      type: 'system',
    }).catch(() => {});
  } else if (!isInternal) {
    await createNotification({
      targetRole: ROLES.ADMIN,
      title: `Ticket Reply: ${ticket.ticketNumber}`,
      message: `${user.name} replied on "${ticket.subject}".`,
      type: 'system',
    }).catch(() => {});
  }

  return message;
};

export const updateTicket = async (ticketId, input) => {
  const existing = await prisma.supportTicket.findUnique({ where: { id: ticketId } });
  if (!existing) {
    throw new ApiError(404, 'Support ticket not found', { code: 'TICKET_NOT_FOUND' });
  }

  const updated = await prisma.supportTicket.update({
    where: { id: ticketId },
    data: {
      ...(input.status !== undefined ? { status: input.status } : {}),
      ...(input.priority !== undefined ? { priority: input.priority } : {}),
    },
    include: TICKET_INCLUDE,
  });

  if (updated.userId && input.status && input.status !== existing.status) {
    await createNotification({
      userId: updated.userId,
      title: `Ticket ${updated.ticketNumber}: ${String(input.status).replace('_', ' ')}`,
      message: `Status updated for "${updated.subject}".`,
      type: 'system',
    }).catch(() => {});
  }

  return updated;
};
