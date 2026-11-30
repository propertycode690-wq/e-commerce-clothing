import { Router } from 'express';
import * as authController from '../controllers/auth.controller.js';
import { optionalAuth, requireAuth } from '../middlewares/auth.middleware.js';
import { authRateLimiter } from '../middlewares/rateLimit.middleware.js';
import { validate } from '../middlewares/validate.middleware.js';
import {
  demoLoginSchema,
  forgotPasswordSchema,
  loginSchema,
  refreshTokenSchema,
  registerSchema,
  resetPasswordSchema,
} from '../validators/auth.validator.js';

const router = Router();

router.post('/register', authRateLimiter, validate(registerSchema), authController.register);
router.post('/login', authRateLimiter, validate(loginSchema), authController.login);
router.post('/demo-login', authRateLimiter, validate(demoLoginSchema), authController.demoLogin);
router.post('/refresh', validate(refreshTokenSchema), authController.refresh);
router.post('/logout', optionalAuth, authController.logout);
router.post('/logout-all', requireAuth, authController.logoutAll);
router.post('/forgot-password', authRateLimiter, validate(forgotPasswordSchema), authController.forgotPassword);
router.post('/reset-password', authRateLimiter, validate(resetPasswordSchema), authController.resetPassword);
router.get('/me', requireAuth, authController.getMe);

export default router;
