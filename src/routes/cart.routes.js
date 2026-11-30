import { Router } from 'express';
import * as cartController from '../controllers/cart.controller.js';
import { optionalAuth, requireAuth } from '../middlewares/auth.middleware.js';
import { validate } from '../middlewares/validate.middleware.js';
import {
  addCartItemSchema,
  applyCartCouponSchema,
  updateCartItemSchema,
} from '../validators/commerce.validator.js';

const router = Router();

router.use(optionalAuth);

router.get('/', cartController.getCart);
router.post('/items', validate(addCartItemSchema), cartController.addItem);
router.patch('/items/:itemId', validate(updateCartItemSchema), cartController.updateItemQuantity);
router.delete('/items/:itemId', cartController.removeItem);
router.post('/coupon', validate(applyCartCouponSchema), cartController.applyCoupon);
router.post('/merge', requireAuth, cartController.mergeGuestCart);
router.delete('/', cartController.clearCart);

export default router;
