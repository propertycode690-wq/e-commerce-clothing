import fs from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { getCloudinaryClient } from '../config/cloudinary.js';
import { resolveUploadFolder, storageConfig } from '../config/storage.js';
import { ApiError } from '../utils/ApiError.js';
import {
  destroyCloudinaryAsset,
  isAssetReferencedInDb,
  resolveAssetCleanupTarget,
} from './mediaLifecycle.service.js';

const hasValidImageSignature = (buffer) => {
  if (!buffer || buffer.length < 12) return false;
  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return true;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    return true;
  }
  // WebP: RIFF....WEBP
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return true;
  }
  return false;
};

const safeUnlink = async (filePath) => {
  if (!filePath) return;
  try {
    await fs.unlink(filePath);
  } catch {
    // Ignore missing temp cleanup errors
  }
};

const readFileBuffer = async (file) => {
  if (Buffer.isBuffer(file?.buffer) && file.buffer.length > 0) {
    return file.buffer;
  }
  if (file?.path) {
    return fs.readFile(file.path);
  }
  return null;
};

const sanitizeFilenameBase = (originalname = 'image') => {
  const ext = path.extname(String(originalname));
  const base = path
    .basename(String(originalname), ext)
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  return base || 'image';
};

const classifyCloudinaryUploadError = (err) => {
  if (err instanceof ApiError) return err;

  const httpCode = err?.http_code || err?.error?.http_code || err?.statusCode;
  const rawCode = String(err?.code || '').toUpperCase();
  const rawMsg = String(err?.message || err?.error?.message || '').toLowerCase();

  if (
    rawCode === 'ETIMEDOUT' ||
    rawCode === 'ESOCKETTIMEDOUT' ||
    httpCode === 499 ||
    rawMsg.includes('timeout') ||
    rawMsg.includes('timed out')
  ) {
    return new ApiError(504, 'Image upload to Cloudinary timed out. Please try again.', {
      code: 'CLOUDINARY_UPLOAD_TIMEOUT',
    });
  }

  if (
    httpCode === 401 ||
    httpCode === 403 ||
    rawMsg.includes('invalid signature') ||
    rawMsg.includes('unknown api_key') ||
    rawMsg.includes('must supply api_key')
  ) {
    return new ApiError(502, 'Cloudinary authentication failed. Verify media storage credentials.', {
      code: 'CLOUDINARY_AUTH_ERROR',
    });
  }

  if (['ENOTFOUND', 'ECONNREFUSED', 'ECONNRESET', 'EAI_AGAIN', 'ENETUNREACH'].includes(rawCode)) {
    return new ApiError(502, 'Unable to reach Cloudinary upload service.', {
      code: 'CLOUDINARY_NETWORK_ERROR',
    });
  }

  if (httpCode && httpCode >= 400 && httpCode < 500) {
    return new ApiError(400, 'Cloudinary rejected the uploaded image file.', {
      code: 'CLOUDINARY_INVALID_FILE',
    });
  }

  return new ApiError(502, 'Cloudinary upload failed. Please try again.', {
    code: 'CLOUDINARY_UPLOAD_FAILED',
  });
};

export const uploadBufferToCloudinary = (client, buffer, options = {}) => {
  const timeoutMs = options.timeoutMs || storageConfig.uploadTimeoutMs;

  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      const timeoutErr = new Error('Cloudinary upload timed out');
      timeoutErr.code = 'ETIMEDOUT';
      reject(timeoutErr);
    }, timeoutMs);

    const uploadStream = client.uploader.upload_stream(
      {
        folder: options.folder,
        resource_type: 'image',
        use_filename: true,
        unique_filename: true,
        filename_override: options.filenameOverride,
        timeout: timeoutMs,
      },
      (err, result) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);

        if (err) {
          return reject(err);
        }
        if (!result?.secure_url || !result?.public_id) {
          return reject(
            new ApiError(502, 'Cloudinary returned an incomplete upload response.', {
              code: 'CLOUDINARY_INVALID_RESPONSE',
            })
          );
        }
        return resolve(result);
      }
    );

    uploadStream.on('error', (streamErr) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(streamErr);
    });

    Readable.from(buffer).pipe(uploadStream);
  });
};

/**
 * Validates all uploaded images (size, MIME, magic bytes) and uploads them
 * to Cloudinary under a predictable folder scope.
 * Never silently falls back to local disk when Cloudinary is unconfigured or fails.
 */
export const processUploadedFiles = async (files = [], options = {}) => {
  if (!Array.isArray(files) || files.length === 0) {
    throw new ApiError(400, 'No image file provided', { code: 'NO_FILE_UPLOADED' });
  }

  if (files.length > storageConfig.maxFilesPerRequest) {
    await Promise.all(files.map((f) => safeUnlink(f?.path)));
    throw new ApiError(
      400,
      `Maximum ${storageConfig.maxFilesPerRequest} images allowed per upload request`,
      { code: 'TOO_MANY_FILES' }
    );
  }

  const prepared = [];
  try {
    for (const file of files) {
      if (!storageConfig.allowedMimeTypes.includes(file.mimetype)) {
        throw new ApiError(400, 'Unsupported file type. Allowed formats: JPEG, PNG, WebP', {
          code: 'INVALID_FILE_TYPE',
        });
      }

      const buffer = await readFileBuffer(file);
      if (!buffer || buffer.length === 0) {
        throw new ApiError(400, `Uploaded file ${file.originalname || ''} is empty`, {
          code: 'EMPTY_FILE',
        });
      }

      if (buffer.length > storageConfig.maxFileSizeBytes) {
        throw new ApiError(400, 'Uploaded file exceeds maximum allowed size (5 MB)', {
          code: 'UPLOAD_ERROR',
        });
      }

      if (!hasValidImageSignature(buffer)) {
        throw new ApiError(400, `Invalid image file signature for ${file.originalname}`, {
          code: 'INVALID_IMAGE_CONTENT',
        });
      }

      prepared.push({ file, buffer });
    }
  } catch (err) {
    await Promise.all(files.map((f) => safeUnlink(f?.path)));
    throw err;
  }

  const targetFolder = resolveUploadFolder(options.folder || options.entityType || 'general');

  const client = options.cloudinaryClient || getCloudinaryClient();
  if (!client) {
    await Promise.all(files.map((f) => safeUnlink(f?.path)));
    if (storageConfig.cloudinaryIncomplete) {
      throw new ApiError(
        503,
        `Cloudinary configuration is incomplete. Missing: ${storageConfig.cloudinaryMissingKeys.join(', ')}`,
        { code: 'CLOUDINARY_INCOMPLETE_CONFIG' }
      );
    }
    throw new ApiError(503, 'Cloudinary media storage is not configured', {
      code: 'CLOUDINARY_NOT_CONFIGURED',
    });
  }

  const succeeded = [];
  const failed = [];

  try {
    for (const { file, buffer } of prepared) {
      try {
        const result = await uploadBufferToCloudinary(client, buffer, {
          folder: targetFolder,
          filenameOverride: sanitizeFilenameBase(file.originalname),
          timeoutMs: options.timeoutMs || storageConfig.uploadTimeoutMs,
        });

        succeeded.push({
          url: result.secure_url,
          publicId: result.public_id,
          storageProvider: 'cloudinary',
          format: result.format || null,
          resourceType: result.resource_type || 'image',
          width: result.width ?? null,
          height: result.height ?? null,
          bytes: result.bytes ?? buffer.length,
          folder: targetFolder,
          originalName: file.originalname,
          mimeType: file.mimetype,
          size: file.size ?? result.bytes ?? buffer.length,
        });
      } catch (uploadErr) {
        const classified = classifyCloudinaryUploadError(uploadErr);
        failed.push({
          originalName: file.originalname,
          code: classified.code,
          message: classified.message,
          statusCode: classified.statusCode,
        });
      }
    }
  } finally {
    // Always clean up any temporary disk files if a disk-based caller was used
    await Promise.all(files.map((f) => safeUnlink(f?.path)));
  }

  if (failed.length > 0) {
    if (succeeded.length === 0) {
      const firstErr = failed[0];
      throw new ApiError(firstErr.statusCode || 502, firstErr.message, {
        code: firstErr.code || 'CLOUDINARY_UPLOAD_FAILED',
        details: {
          uploaded: [],
          failed: failed.map(({ originalName, code, message }) => ({
            originalName,
            code,
            message,
          })),
        },
      });
    }

    throw new ApiError(
      502,
      `Partial upload failure: ${succeeded.length} uploaded, ${failed.length} failed`,
      {
        code: 'PARTIAL_UPLOAD_FAILURE',
        details: {
          uploaded: succeeded,
          failed: failed.map(({ originalName, code, message }) => ({
            originalName,
            code,
            message,
          })),
        },
      }
    );
  }

  return succeeded;
};

/**
 * Deletes an uploaded media asset (Cloudinary or local) after verifying
 * it is not referenced by any active database record.
 */
export const deleteMediaAsset = async (
  { publicId = null, url = null, storageProvider = null, resourceType = 'image' } = {},
  options = {}
) => {
  const target = resolveAssetCleanupTarget({ publicId, url, storageProvider });
  if (!target) {
    throw new ApiError(400, 'Valid publicId or local upload URL is required', {
      code: 'INVALID_FILE_ID',
    });
  }

  const referenced = await isAssetReferencedInDb({
    publicId: target.publicId,
    url: target.url,
  });

  if (referenced) {
    return {
      deleted: false,
      skipped: true,
      reason: 'ASSET_IN_USE',
      publicId: target.publicId,
      storageProvider: target.storageProvider,
    };
  }

  if (target.storageProvider === 'cloudinary') {
    return destroyCloudinaryAsset(target.publicId, {
      resourceType,
      cloudinaryClient: options.cloudinaryClient,
    });
  }

  return deleteUploadedFile(target.publicId);
};

/**
 * Legacy local upload deletion (also supports explicit DELETE /api/uploads/:publicId).
 */
export const deleteUploadedFile = async (publicId) => {
  const cleanName = path.basename(String(publicId || ''));
  if (!cleanName || cleanName !== publicId || !/^[a-zA-Z0-9._-]+$/.test(cleanName)) {
    throw new ApiError(400, 'Invalid file identifier', { code: 'INVALID_FILE_ID' });
  }

  const baseDir = path.resolve(storageConfig.localUploadsDir);
  const targetPath = path.resolve(baseDir, cleanName);

  if (!targetPath.startsWith(baseDir + path.sep)) {
    throw new ApiError(400, 'Invalid file path', { code: 'INVALID_FILE_PATH' });
  }

  try {
    await fs.access(targetPath);
    await fs.unlink(targetPath);
    return { deleted: true, publicId: cleanName, storageProvider: 'local' };
  } catch {
    throw new ApiError(404, 'Uploaded file not found', { code: 'FILE_NOT_FOUND' });
  }
};
