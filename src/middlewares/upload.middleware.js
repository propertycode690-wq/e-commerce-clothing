import multer from 'multer';
import { storageConfig } from '../config/storage.js';
import { ApiError } from '../utils/ApiError.js';

const storage = multer.memoryStorage();

const fileFilter = (_req, file, cb) => {
  if (!storageConfig.allowedMimeTypes.includes(file.mimetype)) {
    return cb(
      new ApiError(400, 'Unsupported file type. Allowed formats: JPEG, PNG, WebP', {
        code: 'INVALID_FILE_TYPE',
      })
    );
  }
  return cb(null, true);
};

export const uploadMiddleware = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: storageConfig.maxFileSizeBytes,
    files: storageConfig.maxFilesPerRequest,
  },
});

export default uploadMiddleware;
