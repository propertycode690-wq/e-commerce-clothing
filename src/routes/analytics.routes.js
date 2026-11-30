import { Router } from 'express';
import * as analyticsController from '../controllers/analytics.controller.js';
import { requireAuth } from '../middlewares/auth.middleware.js';
import { requirePermission, requireRole } from '../middlewares/role.middleware.js';
import { INTERNAL_ROLES } from '../utils/constants.js';

const router = Router();

router.use(requireAuth, requireRole(...INTERNAL_ROLES));

router.get('/dashboard', requirePermission('dashboard'), analyticsController.getDashboard);
router.get('/sales', requirePermission('analytics_sales'), analyticsController.getSales);
router.get('/products', requirePermission('analytics_products'), analyticsController.getProducts);
router.get('/customers', requirePermission('analytics_customers'), analyticsController.getCustomers);

export default router;
