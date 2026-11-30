import { Router } from 'express';
import * as marketingController from '../controllers/marketing.controller.js';
import { requireAuth } from '../middlewares/auth.middleware.js';
import { requirePermission, requireRole } from '../middlewares/role.middleware.js';
import { validate } from '../middlewares/validate.middleware.js';
import { INTERNAL_ROLES, ROLES } from '../utils/constants.js';
import {
  createAffiliateSchema,
  createPayoutSchema,
  updateAffiliateSchema,
} from '../validators/commerce.validator.js';

const router = Router();

router.use(requireAuth);

router.get(
  '/',
  requireRole(...INTERNAL_ROLES),
  requirePermission('affiliates'),
  marketingController.listAffiliates
);
router.post(
  '/',
  requireRole(ROLES.ADMIN, ROLES.MANAGER),
  requirePermission('affiliates'),
  validate(createAffiliateSchema),
  marketingController.createAffiliate
);
router.patch(
  '/:id',
  requireRole(ROLES.ADMIN, ROLES.MANAGER),
  requirePermission('affiliates'),
  validate(updateAffiliateSchema),
  marketingController.updateAffiliate
);
router.post(
  '/:id/payouts',
  requireRole(ROLES.ADMIN),
  requirePermission('affiliates'),
  validate(createPayoutSchema),
  marketingController.createAffiliatePayout
);

export default router;
