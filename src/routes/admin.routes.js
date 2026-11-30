import { Router } from 'express';
import * as adminController from '../controllers/admin.controller.js';
import { requireAuth } from '../middlewares/auth.middleware.js';
import { requirePermission, requireRole } from '../middlewares/role.middleware.js';
import { validate } from '../middlewares/validate.middleware.js';
import { ROLES } from '../utils/constants.js';
import {
  createStaffUserSchema,
  listAdminUsersQuerySchema,
  updateRbacSchema,
  updateUserRoleSchema,
  userIdParamSchema,
} from '../validators/user.validator.js';

const router = Router();

router.use(requireAuth, requireRole(ROLES.ADMIN), requirePermission('users_roles'));

router.get('/users', validate(listAdminUsersQuerySchema), adminController.listUsers);
router.post('/users', validate(createStaffUserSchema), adminController.createUser);
router.patch('/users/:id/role', validate(updateUserRoleSchema), adminController.updateUserRole);
router.delete('/users/:id', validate(userIdParamSchema), adminController.deleteUser);

router.get('/rbac', adminController.getRbac);
router.put('/rbac', validate(updateRbacSchema), adminController.updateRbac);

router.get('/audit-logs', adminController.getAuditLogs);

export default router;
