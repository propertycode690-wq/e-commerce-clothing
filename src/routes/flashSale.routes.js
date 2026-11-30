import { Router } from 'express';
import * as marketingController from '../controllers/marketing.controller.js';
import { requireAuth } from '../middlewares/auth.middleware.js';
import { requirePermission, requireRole } from '../middlewares/role.middleware.js';
import { validate } from '../middlewares/validate.middleware.js';
import { ROLES } from '../utils/constants.js';
import {
  addFlashSaleItemSchema,
  createFlashSaleSchema,
  flashSaleIdParamSchema,
  flashSaleItemParamSchema,
  updateFlashSaleSchema,
} from '../validators/commerce.validator.js';

const router = Router();

router.get('/active', marketingController.listActiveFlashSales);
router.get(
  '/',
  requireAuth,
  requireRole(ROLES.ADMIN, ROLES.MANAGER),
  requirePermission('flash_sale'),
  marketingController.listAllFlashSales
);
router.post(
  '/',
  requireAuth,
  requireRole(ROLES.ADMIN, ROLES.MANAGER),
  requirePermission('flash_sale'),
  validate(createFlashSaleSchema),
  marketingController.createFlashSale
);
router.patch(
  '/:id',
  requireAuth,
  requireRole(ROLES.ADMIN, ROLES.MANAGER),
  requirePermission('flash_sale'),
  validate(updateFlashSaleSchema),
  marketingController.updateFlashSale
);
router.delete(
  '/:id',
  requireAuth,
  requireRole(ROLES.ADMIN),
  requirePermission('flash_sale'),
  validate(flashSaleIdParamSchema),
  marketingController.deleteFlashSale
);
router.post(
  '/:id/items',
  requireAuth,
  requireRole(ROLES.ADMIN, ROLES.MANAGER),
  requirePermission('flash_sale'),
  validate(addFlashSaleItemSchema),
  marketingController.addFlashSaleItem
);
router.delete(
  '/:id/items/:productId',
  requireAuth,
  requireRole(ROLES.ADMIN, ROLES.MANAGER),
  requirePermission('flash_sale'),
  validate(flashSaleItemParamSchema),
  marketingController.removeFlashSaleItem
);

export default router;
