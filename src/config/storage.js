import path from 'path';
import { fileURLToPath } from 'url';
import { env } from './env.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/**
 * Media storage configuration placeholder (Local uploads directory & Cloudinary).
 * Cloud upload integration is deferred until the media/products phase.
 */
export const storageConfig = {
  localUploadsDir: path.resolve(__dirname, '../../uploads'),
  maxFileSizeBytes: 5 * 1024 * 1024, // 5 MB
  allowedMimeTypes: ['image/jpeg', 'image/png', 'image/webp'],
  cloudinaryConfigured: Boolean(
    env.CLOUDINARY_CLOUD_NAME && env.CLOUDINARY_API_KEY && env.CLOUDINARY_API_SECRET
  ),
};

export default storageConfig;
