import { Router } from 'express';
import * as couponController from '../controllers/coupon.controller.js';
import { optionalAuth, requireAuth } from '../middlewares/auth.middleware.js';
import { requirePermission, requireRole } from '../middlewares/role.middleware.js';
import { validate } from '../middlewares/validate.middleware.js';
import { INTERNAL_ROLES, ROLES } from '../utils/constants.js';
import {
  couponIdParamSchema,
  createCouponSchema,
  updateCouponSchema,
  validateCouponSchema,
} from '../validators/coupon.validator.js';

const router = Router();

router.post('/validate', optionalAuth, validate(validateCouponSchema), couponController.validateCoupon);
router.get(
  '/',
  requireAuth,
  requireRole(...INTERNAL_ROLES),
  requirePermission('coupons'),
  couponController.listCoupons
);
router.post(
  '/',
  requireAuth,
  requireRole(ROLES.ADMIN, ROLES.MANAGER),
  requirePermission('coupons'),
  validate(createCouponSchema),
  couponController.createCoupon
);
router.patch(
  '/:id',
  requireAuth,
  requireRole(ROLES.ADMIN, ROLES.MANAGER),
  requirePermission('coupons'),
  validate(updateCouponSchema),
  couponController.updateCoupon
);
router.delete(
  '/:id',
  requireAuth,
  requireRole(ROLES.ADMIN, ROLES.MANAGER),
  requirePermission('coupons'),
  validate(couponIdParamSchema),
  couponController.deleteCoupon
);

export default router;
