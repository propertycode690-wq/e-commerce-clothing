import { Router } from 'express';
import * as inventoryController from '../controllers/inventory.controller.js';
import * as productController from '../controllers/product.controller.js';
import { optionalAuth, requireAuth } from '../middlewares/auth.middleware.js';
import { bulkUploadMiddleware } from '../middlewares/bulkUpload.middleware.js';
import { requirePermission, requireRole } from '../middlewares/role.middleware.js';
import { validate } from '../middlewares/validate.middleware.js';
import { CATALOG_EDITOR_ROLES, ROLES } from '../utils/constants.js';
import { adjustInventorySchema } from '../validators/commerce.validator.js';
import {
  bulkImportSchema,
  bulkPreviewRowsSchema,
  bulkTemplateQuerySchema,
  createProductSchema,
  listProductsQuerySchema,
  updateProductSchema,
} from '../validators/product.validator.js';

const router = Router();

router.get('/', optionalAuth, validate(listProductsQuerySchema), productController.listProducts);
router.get('/featured', productController.getFeaturedProducts);
router.get('/offers', productController.getOfferCategories);

// Bulk product upload endpoints (Admin-only, registered before /:idOrSlug)
router.get(
  '/bulk/meta',
  requireAuth,
  requireRole(ROLES.ADMIN),
  requirePermission('products'),
  productController.getBulkMeta
);
router.get(
  '/bulk/template',
  requireAuth,
  requireRole(ROLES.ADMIN),
  requirePermission('products'),
  validate(bulkTemplateQuerySchema),
  productController.downloadBulkTemplate
);
router.post(
  '/bulk/preview',
  requireAuth,
  requireRole(ROLES.ADMIN),
  requirePermission('products'),
  bulkUploadMiddleware.single('file'),
  productController.previewBulkFile
);
router.post(
  '/bulk/preview-rows',
  requireAuth,
  requireRole(ROLES.ADMIN),
  requirePermission('products'),
  validate(bulkPreviewRowsSchema),
  productController.previewBulkRows
);
router.post(
  '/bulk/import',
  requireAuth,
  requireRole(ROLES.ADMIN),
  requirePermission('products'),
  bulkUploadMiddleware.single('file'),
  validate(bulkImportSchema),
  productController.importBulkProducts
);

router.get('/:idOrSlug', optionalAuth, productController.getProductByIdOrSlug);

router.post(
  '/',
  requireAuth,
  requireRole(...CATALOG_EDITOR_ROLES),
  requirePermission('products'),
  validate(createProductSchema),
  productController.createProduct
);
router.patch(
  '/:id',
  requireAuth,
  requireRole(...CATALOG_EDITOR_ROLES),
  requirePermission('products'),
  validate(updateProductSchema),
  productController.updateProduct
);
router.delete(
  '/:id',
  requireAuth,
  requireRole(...CATALOG_EDITOR_ROLES),
  requirePermission('products'),
  productController.deleteProduct
);

router.get(
  '/:id/inventory',
  requireAuth,
  requireRole(...CATALOG_EDITOR_ROLES),
  inventoryController.listMovements
);
router.post(
  '/:id/inventory/adjust',
  requireAuth,
  requireRole(...CATALOG_EDITOR_ROLES),
  validate(adjustInventorySchema),
  inventoryController.adjustStock
);

export default router;
