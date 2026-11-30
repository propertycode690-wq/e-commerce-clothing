import { Router } from 'express';
import * as inventoryController from '../controllers/inventory.controller.js';
import { requireAuth } from '../middlewares/auth.middleware.js';
import { requireRole } from '../middlewares/role.middleware.js';
import { validate } from '../middlewares/validate.middleware.js';
import { CATALOG_EDITOR_ROLES, INTERNAL_ROLES } from '../utils/constants.js';
import { adjustInventorySchema } from '../validators/commerce.validator.js';

const router = Router();

router.use(requireAuth, requireRole(...INTERNAL_ROLES));

router.get('/overview', inventoryController.getOverview);
router.get('/movements', inventoryController.listMovements);
router.post(
  '/adjust',
  requireRole(...CATALOG_EDITOR_ROLES),
  validate(adjustInventorySchema),
  inventoryController.adjustStock
);

export default router;
