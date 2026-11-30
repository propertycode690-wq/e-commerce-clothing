import { Router } from 'express';
import * as userController from '../controllers/user.controller.js';
import { requireAuth } from '../middlewares/auth.middleware.js';
import { validate } from '../middlewares/validate.middleware.js';
import { addSavedPaymentMethodSchema } from '../validators/commerce.validator.js';
import {
  addressIdParamSchema,
  changePasswordSchema,
  createAddressSchema,
  updateAddressSchema,
  updateProfileSchema,
} from '../validators/user.validator.js';

const router = Router();

router.use(requireAuth);

router.get('/profile', userController.getProfile);
router.patch('/profile', validate(updateProfileSchema), userController.updateProfile);
router.patch('/change-password', validate(changePasswordSchema), userController.changePassword);

router.get('/addresses', userController.listAddresses);
router.post('/addresses', validate(createAddressSchema), userController.createAddress);
router.patch('/addresses/:id', validate(updateAddressSchema), userController.updateAddress);
router.delete('/addresses/:id', validate(addressIdParamSchema), userController.deleteAddress);
router.patch('/addresses/:id/default', validate(addressIdParamSchema), userController.setDefaultAddress);

router.get('/wallet', userController.getWallet);
router.get('/payment-methods', userController.listSavedPaymentMethods);
router.post('/payment-methods', validate(addSavedPaymentMethodSchema), userController.addSavedPaymentMethod);
router.patch('/payment-methods/:id/default', userController.setDefaultSavedPaymentMethod);
router.delete('/payment-methods/:id', userController.deleteSavedPaymentMethod);

export default router;
