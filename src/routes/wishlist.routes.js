import { Router } from 'express';
import * as wishlistController from '../controllers/wishlist.controller.js';
import { requireAuth } from '../middlewares/auth.middleware.js';
import { validate } from '../middlewares/validate.middleware.js';
import { addWishlistItemSchema } from '../validators/commerce.validator.js';

const router = Router();

router.use(requireAuth);

router.get('/', wishlistController.getWishlist);
router.post('/items', validate(addWishlistItemSchema), wishlistController.addItem);
router.delete('/items/:productId', wishlistController.removeItem);

export default router;
