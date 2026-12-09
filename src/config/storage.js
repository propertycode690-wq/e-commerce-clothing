import path from 'path';
import { fileURLToPath } from 'url';
import { cloudinaryEnvStatus } from './env.js';
import { ApiError } from '../utils/ApiError.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const FOLDER_SCOPE_MAP = Object.freeze({
  product: 'products',
  products: 'products',
  category: 'categories',
  categories: 'categories',
  brand: 'brands',
  brands: 'brands',
  collection: 'collections',
  collections: 'collections',
  campaign: 'campaigns',
  campaigns: 'campaigns',
  store: 'store',
  settings: 'store',
  general: 'general',
  test: 'test-smoke',
  'test-smoke': 'test-smoke',
});

/**
 * Centralized media storage configuration.
 * - Primary storage for new uploads: Cloudinary
 * - Legacy local /uploads directory remains mounted for existing local assets.
 */
export const storageConfig = {
  localUploadsDir: path.resolve(__dirname, '../../uploads'),
  maxFileSizeBytes: 5 * 1024 * 1024, // 5 MB
  maxFilesPerRequest: 8,
  uploadTimeoutMs: 30000, // 30 seconds per asset upload
  allowedMimeTypes: ['image/jpeg', 'image/png', 'image/webp'],
  cloudinaryConfigured: cloudinaryEnvStatus.configured,
  cloudinaryIncomplete: cloudinaryEnvStatus.incomplete,
  cloudinaryMissingKeys: cloudinaryEnvStatus.missingKeys,
  cloudinaryFolder: cloudinaryEnvStatus.folder,
  folderScopes: FOLDER_SCOPE_MAP,
};

/**
 * Resolves a safe, predictable Cloudinary folder path under the configured root folder.
 */
export const resolveUploadFolder = (requestedScope = 'general') => {
  const baseFolder = storageConfig.cloudinaryFolder || 'la-primora';
  const raw = String(requestedScope || 'general').trim().toLowerCase();
  if (!raw) {
    return `${baseFolder}/general`;
  }

  if (raw.includes('..') || raw.includes('\\') || !/^[a-z0-9_-]+$/.test(raw)) {
    throw new ApiError(400, 'Invalid upload folder scope', {
      code: 'INVALID_UPLOAD_FOLDER',
    });
  }

  const mappedScope = FOLDER_SCOPE_MAP[raw];
  if (!mappedScope) {
    throw new ApiError(400, 'Unsupported upload folder scope', {
      code: 'INVALID_UPLOAD_FOLDER',
    });
  }

  return `${baseFolder}/${mappedScope}`;
};

export default storageConfig;
