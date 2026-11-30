import { Router } from 'express';
import * as returnController from '../controllers/return.controller.js';
import { requireAuth } from '../middlewares/auth.middleware.js';
import { requirePermission, requireRole } from '../middlewares/role.middleware.js';
import { validate } from '../middlewares/validate.middleware.js';
import { INTERNAL_ROLES } from '../utils/constants.js';
import {
  createReturnSchema,
  updateReturnStatusSchema,
} from '../validators/commerce.validator.js';

const router = Router();

router.use(requireAuth);

router.post('/', validate(createReturnSchema), returnController.createReturn);
router.get('/my-returns', returnController.getMyReturns);
router.get(
  '/',
  requireRole(...INTERNAL_ROLES),
  requirePermission('returns'),
  returnController.listReturns
);
router.patch(
  '/:id/status',
  requireRole(...INTERNAL_ROLES),
  requirePermission('returns'),
  validate(updateReturnStatusSchema),
  returnController.updateReturnStatus
);

export default router;
