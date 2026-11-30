import { Router } from 'express';
import * as brandController from '../controllers/brand.controller.js';
import { requireAuth } from '../middlewares/auth.middleware.js';
import { requirePermission, requireRole } from '../middlewares/role.middleware.js';
import { validate } from '../middlewares/validate.middleware.js';
import { CATALOG_EDITOR_ROLES } from '../utils/constants.js';
import {
  createBrandSchema,
  updateBrandSchema,
} from '../validators/category.validator.js';

const router = Router();

router.get('/', brandController.listBrands);
router.get('/:idOrSlug', brandController.getBrandByIdOrSlug);
router.post(
  '/',
  requireAuth,
  requireRole(...CATALOG_EDITOR_ROLES),
  requirePermission('brands'),
  validate(createBrandSchema),
  brandController.createBrand
);
router.patch(
  '/:id',
  requireAuth,
  requireRole(...CATALOG_EDITOR_ROLES),
  requirePermission('brands'),
  validate(updateBrandSchema),
  brandController.updateBrand
);
router.delete(
  '/:id',
  requireAuth,
  requireRole(...CATALOG_EDITOR_ROLES),
  requirePermission('brands'),
  brandController.deleteBrand
);

export default router;
