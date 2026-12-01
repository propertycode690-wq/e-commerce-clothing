import { Router } from 'express';
import * as uploadController from '../controllers/upload.controller.js';
import { requireAuth } from '../middlewares/auth.middleware.js';
import { requireRole } from '../middlewares/role.middleware.js';
import { uploadMiddleware } from '../middlewares/upload.middleware.js';
import { CATALOG_EDITOR_ROLES } from '../utils/constants.js';

const router = Router();

router.use(requireAuth, requireRole(...CATALOG_EDITOR_ROLES));

router.post('/image', uploadMiddleware.single('image'), uploadController.uploadSingleImage);
router.post('/images', uploadMiddleware.array('images', 8), uploadController.uploadMultipleImages);
router.post('/delete', uploadController.deleteImage);
router.delete('/', uploadController.deleteImage);
router.delete('/:publicId', uploadController.deleteImage);

export default router;
