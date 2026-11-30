import { Router } from 'express';
import * as collectionController from '../controllers/collection.controller.js';
import { requireAuth } from '../middlewares/auth.middleware.js';
import { requirePermission, requireRole } from '../middlewares/role.middleware.js';
import { validate } from '../middlewares/validate.middleware.js';
import { CATALOG_EDITOR_ROLES } from '../utils/constants.js';
import {
  collectionIdParamSchema,
  collectionProductParamSchema,
  collectionProductsSchema,
  createCollectionSchema,
  updateCollectionSchema,
} from '../validators/category.validator.js';

const router = Router();

router.get('/', collectionController.listCollections);
router.get('/:idOrSlug', collectionController.getCollectionByIdOrSlug);
router.post(
  '/',
  requireAuth,
  requireRole(...CATALOG_EDITOR_ROLES),
  requirePermission('collections'),
  validate(createCollectionSchema),
  collectionController.createCollection
);
router.patch(
  '/:id',
  requireAuth,
  requireRole(...CATALOG_EDITOR_ROLES),
  requirePermission('collections'),
  validate(updateCollectionSchema),
  collectionController.updateCollection
);
router.delete(
  '/:id',
  requireAuth,
  requireRole(...CATALOG_EDITOR_ROLES),
  requirePermission('collections'),
  validate(collectionIdParamSchema),
  collectionController.deleteCollection
);
router.post(
  '/:id/products',
  requireAuth,
  requireRole(...CATALOG_EDITOR_ROLES),
  requirePermission('collections'),
  validate(collectionProductsSchema),
  collectionController.addProducts
);
router.patch(
  '/:id/products/reorder',
  requireAuth,
  requireRole(...CATALOG_EDITOR_ROLES),
  requirePermission('collections'),
  validate(collectionProductsSchema),
  collectionController.reorderProducts
);
router.delete(
  '/:id/products/:productId',
  requireAuth,
  requireRole(...CATALOG_EDITOR_ROLES),
  requirePermission('collections'),
  validate(collectionProductParamSchema),
  collectionController.removeProduct
);

export default router;
