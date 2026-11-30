import { Router } from 'express';
import * as orderController from '../controllers/order.controller.js';
import { requireAuth } from '../middlewares/auth.middleware.js';
import { requirePermission, requireRole } from '../middlewares/role.middleware.js';
import { validate } from '../middlewares/validate.middleware.js';
import { INTERNAL_ROLES } from '../utils/constants.js';
import {
  cancelOrderSchema,
  createOrderSchema,
  updateOrderStatusSchema,
} from '../validators/order.validator.js';

const router = Router();

router.use(requireAuth);

router.post('/', validate(createOrderSchema), orderController.createOrder);
router.get('/my-orders', orderController.getMyOrders);
router.get(
  '/',
  requireRole(...INTERNAL_ROLES),
  requirePermission('orders'),
  orderController.listOrders
);
router.get('/:id', orderController.getOrderById);
router.patch(
  '/:id/status',
  requireRole(...INTERNAL_ROLES),
  requirePermission('orders'),
  validate(updateOrderStatusSchema),
  orderController.updateOrderStatus
);
router.post('/:id/cancel', validate(cancelOrderSchema), orderController.cancelOrder);
router.get('/:id/invoice', orderController.getOrderInvoice);

export default router;
