import { Router } from 'express';
import { z } from 'zod';
import * as uploadController from '../controllers/upload.controller.js';
import { requireAuth } from '../middlewares/auth.middleware.js';
import { uploadRateLimiter } from '../middlewares/rateLimit.middleware.js';
import { requireRole } from '../middlewares/role.middleware.js';
import { uploadMiddleware } from '../middlewares/upload.middleware.js';
import { validate } from '../middlewares/validate.middleware.js';
import { CATALOG_EDITOR_ROLES, ROLES } from '../utils/constants.js';

const deleteMediaBodySchema = {
  body: z
    .object({
      publicId: z.string().trim().min(1).max(255).optional(),
      url: z.string().trim().min(1).max(1000).optional(),
      storageProvider: z.enum(['cloudinary', 'local']).optional(),
      resourceType: z.enum(['image', 'video', 'raw']).optional(),
    })
    .refine((data) => Boolean(data.publicId || data.url), {
      message: 'Either publicId or url is required',
    }),
};

const router = Router();

router.use(requireAuth, requireRole(...CATALOG_EDITOR_ROLES));

router.get('/status', uploadController.getUploadStatus);
router.get('/cleanup-tasks', requireRole(ROLES.ADMIN), uploadController.listCleanupTasks);
router.post('/cleanup-tasks/retry', requireRole(ROLES.ADMIN), uploadController.retryCleanupTasks);
router.post('/image', uploadRateLimiter, uploadMiddleware.single('image'), uploadController.uploadSingleImage);
router.post('/images', uploadRateLimiter, uploadMiddleware.array('images', 8), uploadController.uploadMultipleImages);
router.post('/delete', validate(deleteMediaBodySchema), uploadController.deleteImageByBody);
router.delete('/:publicId', uploadController.deleteImage);

export default router;
