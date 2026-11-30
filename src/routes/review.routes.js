import { Router } from 'express';
import * as reviewController from '../controllers/review.controller.js';
import { requireAuth } from '../middlewares/auth.middleware.js';
import { requirePermission, requireRole } from '../middlewares/role.middleware.js';
import { validate } from '../middlewares/validate.middleware.js';
import { INTERNAL_ROLES } from '../utils/constants.js';
import {
  createReviewSchema,
  moderateReviewSchema,
} from '../validators/commerce.validator.js';

const router = Router();

router.get('/product/:productId', reviewController.listProductReviews);
router.post('/', requireAuth, validate(createReviewSchema), reviewController.submitReview);
router.get(
  '/',
  requireAuth,
  requireRole(...INTERNAL_ROLES),
  requirePermission('reviews'),
  reviewController.listAllReviews
);
router.patch(
  '/:id/moderate',
  requireAuth,
  requireRole(...INTERNAL_ROLES),
  requirePermission('reviews'),
  validate(moderateReviewSchema),
  reviewController.moderateReview
);
router.delete('/:id', requireAuth, reviewController.deleteReview);

export default router;
