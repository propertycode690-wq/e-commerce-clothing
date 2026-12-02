import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import multer from 'multer';
import { ApiError } from '../utils/ApiError.js';

export const BULK_TEMP_DIR = path.join(os.tmpdir(), 'laprimora-bulk-imports');
export const BULK_MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB

const ALLOWED_EXTENSIONS = new Set(['.xlsx', '.csv']);
const ALLOWED_MIME_TYPES = new Set([
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel',
  'application/zip',
  'application/x-zip-compressed',
  'application/x-zip',
  'text/csv',
  'text/comma-separated-values',
  'text/x-csv',
  'application/x-csv',
  'application/csv',
  'text/plain',
  'application/octet-stream',
]);

const storage = multer.diskStorage({
  destination(_req, _file, cb) {
    fs.mkdirSync(BULK_TEMP_DIR, { recursive: true });
    cb(null, BULK_TEMP_DIR);
  },
  filename(_req, file, cb) {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const safeExt = ALLOWED_EXTENSIONS.has(ext) ? ext : '.tmp';
    const base = path
      .basename(file.originalname || 'bulk-upload', ext)
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .slice(0, 40);
    cb(null, `${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${base}${safeExt}`);
  },
});

const fileFilter = (_req, file, cb) => {
  const ext = path.extname(file.originalname || '').toLowerCase();
  const mime = String(file.mimetype || '').toLowerCase();

  if (!ALLOWED_EXTENSIONS.has(ext)) {
    return cb(
      new ApiError(400, 'Unsupported file format. Please upload an .xlsx or .csv file.', {
        code: 'INVALID_BULK_FILE_TYPE',
      })
    );
  }

  if (mime && !ALLOWED_MIME_TYPES.has(mime)) {
    return cb(
      new ApiError(400, 'Invalid file MIME type. Allowed formats: Excel (.xlsx) and CSV (.csv).', {
        code: 'INVALID_BULK_FILE_TYPE',
      })
    );
  }

  return cb(null, true);
};

export const bulkUploadMiddleware = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: BULK_MAX_FILE_SIZE_BYTES,
    files: 1,
  },
});

export default bulkUploadMiddleware;
