import { Router } from 'express';
import * as customerController from '../controllers/customer.controller.js';
import { requireAuth } from '../middlewares/auth.middleware.js';
import { requirePermission, requireRole } from '../middlewares/role.middleware.js';
import { validate } from '../middlewares/validate.middleware.js';
import { INTERNAL_ROLES } from '../utils/constants.js';
import {
  createCustomerSchema,
  customerIdParamSchema,
  listCustomersQuerySchema,
  updateCustomerSchema,
} from '../validators/customer.validator.js';

const router = Router();

router.use(requireAuth, requireRole(...INTERNAL_ROLES));

router.get('/', requirePermission('customers'), validate(listCustomersQuerySchema), customerController.listCustomers);
router.post('/', requirePermission('customers'), validate(createCustomerSchema), customerController.createCustomer);
router.get('/segments', requirePermission('customer_segments'), customerController.getSegments);
router.get('/:id', requirePermission('customers'), validate(customerIdParamSchema), customerController.getCustomerById);
router.patch('/:id', requirePermission('customers'), validate(updateCustomerSchema), customerController.updateCustomer);

export default router;
