import { Router } from 'express';
import * as paymentController from '../controllers/payment.controller.js';
import { requireAuth } from '../middlewares/auth.middleware.js';
import { requireRole } from '../middlewares/role.middleware.js';
import { validate } from '../middlewares/validate.middleware.js';
import { ROLES } from '../utils/constants.js';
import {
  createRefundSchema,
  razorpayOrderSchema,
  razorpayVerifySchema,
  rejectUpiPaymentSchema,
  submitUpiReferenceSchema,
  verifyUpiPaymentSchema,
} from '../validators/commerce.validator.js';

const router = Router();

router.post('/razorpay/order', requireAuth, validate(razorpayOrderSchema), paymentController.createRazorpayOrder);
router.post('/razorpay/verify', requireAuth, validate(razorpayVerifySchema), paymentController.verifyRazorpayPayment);
router.post('/razorpay/webhook', paymentController.handleRazorpayWebhook);
router.post(
  '/:orderId/upi/submit-reference',
  requireAuth,
  validate(submitUpiReferenceSchema),
  paymentController.submitUpiReference
);
router.post(
  '/:orderId/upi/verify',
  requireAuth,
  requireRole(ROLES.ADMIN),
  validate(verifyUpiPaymentSchema),
  paymentController.verifyUpiPayment
);
router.post(
  '/:orderId/upi/reject',
  requireAuth,
  requireRole(ROLES.ADMIN),
  validate(rejectUpiPaymentSchema),
  paymentController.rejectUpiPayment
);
router.post(
  '/:orderId/refund',
  requireAuth,
  requireRole(ROLES.ADMIN, ROLES.MANAGER),
  validate(createRefundSchema),
  paymentController.createRefund
);
router.get('/:orderId', requireAuth, paymentController.getOrderPayments);

export default router;
