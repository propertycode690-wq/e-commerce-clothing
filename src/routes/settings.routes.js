import { Router } from 'express';
import * as settingsController from '../controllers/settings.controller.js';
import { requireAuth } from '../middlewares/auth.middleware.js';
import { requirePermission, requireRole } from '../middlewares/role.middleware.js';
import { validate } from '../middlewares/validate.middleware.js';
import { ROLES } from '../utils/constants.js';
import {
  testCloudinaryConnectionSchema,
  updateCloudinarySettingsSchema,
  updatePaymentSettingsSchema,
  updateShippingSettingsSchema,
  updateStoreSettingsSchema,
  upsertCourierSchema,
} from '../validators/settings.validator.js';

const router = Router();

router.get('/public', settingsController.getPublicSettings);

router.use(requireAuth, requireRole(ROLES.ADMIN));

router.get('/store', requirePermission('store_settings'), settingsController.getStoreSettings);
router.get('/email-status', requirePermission('store_settings'), settingsController.getEmailStatus);
router.get(
  '/media/cloudinary',
  requirePermission('store_settings'),
  settingsController.getCloudinarySettings
);
router.put(
  '/media/cloudinary',
  requirePermission('store_settings'),
  validate(updateCloudinarySettingsSchema),
  settingsController.updateCloudinarySettings
);
router.post(
  '/media/cloudinary/test',
  requirePermission('store_settings'),
  validate(testCloudinaryConnectionSchema),
  settingsController.testCloudinaryConnection
);
router.put(
  '/store',
  requirePermission('store_settings'),
  validate(updateStoreSettingsSchema),
  settingsController.updateStoreSettings
);
router.get('/payment', requirePermission('payment_settings'), settingsController.getPaymentSettings);
router.put(
  '/payment',
  requirePermission('payment_settings'),
  validate(updatePaymentSettingsSchema),
  settingsController.updatePaymentSettings
);
router.get('/shipping', requirePermission('shipping_settings'), settingsController.getShippingSettings);
router.put(
  '/shipping',
  requirePermission('shipping_settings'),
  validate(updateShippingSettingsSchema),
  settingsController.updateShippingSettings
);
router.post(
  '/couriers',
  requirePermission('shipping_settings'),
  validate(upsertCourierSchema),
  settingsController.upsertCourier
);

export default router;
