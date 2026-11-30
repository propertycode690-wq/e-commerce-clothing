import { Router } from 'express';
import * as categoryController from '../controllers/category.controller.js';
import { requireAuth } from '../middlewares/auth.middleware.js';
import { requirePermission, requireRole } from '../middlewares/role.middleware.js';
import { validate } from '../middlewares/validate.middleware.js';
import { CATALOG_EDITOR_ROLES } from '../utils/constants.js';
import {
  createCategorySchema,
  updateCategorySchema,
} from '../validators/category.validator.js';

const router = Router();

router.get('/', categoryController.listCategories);
router.get('/:idOrSlug', categoryController.getCategoryByIdOrSlug);
router.post(
  '/',
  requireAuth,
  requireRole(...CATALOG_EDITOR_ROLES),
  requirePermission('categories'),
  validate(createCategorySchema),
  categoryController.createCategory
);
router.patch(
  '/:id',
  requireAuth,
  requireRole(...CATALOG_EDITOR_ROLES),
  requirePermission('categories'),
  validate(updateCategorySchema),
  categoryController.updateCategory
);
router.delete(
  '/:id',
  requireAuth,
  requireRole(...CATALOG_EDITOR_ROLES),
  requirePermission('categories'),
  categoryController.deleteCategory
);

export default router;
