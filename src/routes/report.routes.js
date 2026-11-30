import { Router } from 'express';
import * as reportController from '../controllers/report.controller.js';
import { requireAuth } from '../middlewares/auth.middleware.js';
import { requirePermission, requireRole } from '../middlewares/role.middleware.js';
import { validate } from '../middlewares/validate.middleware.js';
import { INTERNAL_ROLES } from '../utils/constants.js';
import { generateReportSchema } from '../validators/commerce.validator.js';

const router = Router();

router.use(requireAuth, requireRole(...INTERNAL_ROLES), requirePermission('reports'));

router.get('/', reportController.listReports);
router.post('/generate', validate(generateReportSchema), reportController.generateReport);
router.get('/:id/export', reportController.exportReport);

export default router;
