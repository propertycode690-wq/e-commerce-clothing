import { Router } from 'express';
import * as marketingController from '../controllers/marketing.controller.js';
import { requireAuth } from '../middlewares/auth.middleware.js';
import { requirePermission, requireRole } from '../middlewares/role.middleware.js';
import { validate } from '../middlewares/validate.middleware.js';
import { INTERNAL_ROLES, ROLES } from '../utils/constants.js';
import {
  campaignIdParamSchema,
  createCampaignSchema,
  updateCampaignSchema,
} from '../validators/commerce.validator.js';

const router = Router();

router.use(requireAuth);

router.get(
  '/',
  requireRole(...INTERNAL_ROLES),
  requirePermission('campaigns'),
  marketingController.listCampaigns
);
router.post(
  '/',
  requireRole(ROLES.ADMIN, ROLES.MANAGER),
  requirePermission('campaigns'),
  validate(createCampaignSchema),
  marketingController.createCampaign
);
router.patch(
  '/:id',
  requireRole(ROLES.ADMIN, ROLES.MANAGER),
  requirePermission('campaigns'),
  validate(updateCampaignSchema),
  marketingController.updateCampaign
);
router.delete(
  '/:id',
  requireRole(ROLES.ADMIN, ROLES.MANAGER),
  requirePermission('campaigns'),
  validate(campaignIdParamSchema),
  marketingController.deleteCampaign
);

export default router;
