import { Router } from 'express';
import * as supportController from '../controllers/support.controller.js';
import { optionalAuth, requireAuth } from '../middlewares/auth.middleware.js';
import { requireRole } from '../middlewares/role.middleware.js';
import { validate } from '../middlewares/validate.middleware.js';
import { INTERNAL_ROLES } from '../utils/constants.js';
import {
  contactSupportSchema,
  newsletterSchema,
  ticketMessageSchema,
  updateTicketSchema,
} from '../validators/commerce.validator.js';

const router = Router();

router.post('/contact', optionalAuth, validate(contactSupportSchema), supportController.submitContact);
router.post('/newsletter/subscribe', validate(newsletterSchema), supportController.subscribeNewsletter);
router.get('/tickets', requireAuth, supportController.listTickets);
router.post('/tickets', requireAuth, validate(contactSupportSchema), supportController.submitContact);
router.get('/tickets/:id', requireAuth, supportController.getTicketById);
router.post('/tickets/:id/messages', requireAuth, validate(ticketMessageSchema), supportController.addTicketMessage);
router.patch(
  '/tickets/:id',
  requireAuth,
  requireRole(...INTERNAL_ROLES),
  validate(updateTicketSchema),
  supportController.updateTicket
);

export default router;
