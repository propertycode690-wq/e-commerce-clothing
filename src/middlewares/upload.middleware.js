import fs from 'fs';
import path from 'path';
import multer from 'multer';
import { storageConfig } from '../config/storage.js';
import { ApiError } from '../utils/ApiError.js';

const storage = multer.diskStorage({
  destination(_req, _file, cb) {
    fs.mkdirSync(storageConfig.localUploadsDir, { recursive: true });
    cb(null, storageConfig.localUploadsDir);
  },
  filename(_req, file, cb) {
    const ext = path.extname(file.originalname).toLowerCase();
    const safeBase = path
      .basename(file.originalname, ext)
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .slice(0, 40);
    cb(null, `${Date.now()}-${safeBase}${ext}`);
  },
});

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
    files: 8,
  },
});

export default uploadMiddleware;
