import fs from 'node:fs/promises';
import path from 'node:path';
import { storageConfig } from '../config/storage.js';
import { ApiError } from '../utils/ApiError.js';
import {
  destroyCloudinaryAsset,
  extractCloudinaryPublicId,
  resolveActiveCloudinaryCredentials,
  uploadFileToCloudinary,
} from './cloudinary.service.js';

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
  try {
    await fs.unlink(filePath);
  } catch {
    // Ignore missing temp cleanup errors
  }
};

const validateImageFileSignature = async (file) => {
  const fd = await fs.open(file.path, 'r');
  const header = Buffer.alloc(16);
  try {
    await fd.read(header, 0, 16, 0);
  } finally {
    await fd.close();
  }

  if (!hasValidImageSignature(header)) {
    throw new ApiError(400, `Invalid image file signature for ${file.originalname}`, {
      code: 'INVALID_IMAGE_CONTENT',
    });
  }
};

export const processUploadedFiles = async (files = []) => {
  if (!Array.isArray(files) || files.length === 0) {
    throw new ApiError(400, 'No image file provided', { code: 'NO_FILE_UPLOADED' });
  }

  const creds = await resolveActiveCloudinaryCredentials();
  const useCloudinary = Boolean(creds.configured && creds.enabled);
  const results = [];

  try {
    for (const file of files) {
      await validateImageFileSignature(file);

      if (useCloudinary) {
        try {
          const uploaded = await uploadFileToCloudinary(file.path, creds);
          results.push({
            publicId: uploaded.publicId,
            url: uploaded.url,
            originalName: file.originalname,
            mimeType: file.mimetype,
            size: file.size,
            width: uploaded.width,
            height: uploaded.height,
            storageProvider: 'cloudinary',
          });
        } finally {
          await safeUnlink(file.path);
        }
      } else {
        results.push({
          publicId: file.filename,
          url: `/uploads/${file.filename}`,
          originalName: file.originalname,
          mimeType: file.mimetype,
          size: file.size,
          storageProvider: 'local',
        });
      }
    }

    return results;
  } catch (err) {
    await Promise.all(files.map((f) => safeUnlink(f.path)));
    throw err;
  }
};

const isFlatLocalFilename = (val) => {
  const str = String(val || '').trim();
  const cleanName = path.basename(str);
  return Boolean(cleanName && cleanName === str && /^[a-zA-Z0-9._-]+$/.test(cleanName));
};

const deleteLocalFileByName = async (filename) => {
  const baseDir = path.resolve(storageConfig.localUploadsDir);
  const targetPath = path.resolve(baseDir, filename);

  if (!targetPath.startsWith(baseDir + path.sep)) {
    throw new ApiError(400, 'Invalid file path', { code: 'INVALID_FILE_PATH' });
  }

  try {
    await fs.access(targetPath);
    await fs.unlink(targetPath);
    return { deleted: true, publicId: filename, storageProvider: 'local' };
  } catch {
    throw new ApiError(404, 'Uploaded file not found', { code: 'FILE_NOT_FOUND' });
  }
};

const extractLocalUploadFilename = (url = '') => {
  const trimmed = String(url).trim();
  if (trimmed.startsWith('/uploads/')) {
    return trimmed.slice('/uploads/'.length);
  }
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.pathname.startsWith('/uploads/')) {
        return parsed.pathname.slice('/uploads/'.length);
      }
    } catch {
      return null;
    }
  }
  return null;
};

export const deleteUploadedFile = async (publicIdInput, options = {}) => {
  let identifier = String(publicIdInput || options.publicId || '').trim();
  const url = String(options.url || '').trim();
  const hintedProvider = String(options.storageProvider || '').trim().toLowerCase();
  const localFromUrl = extractLocalUploadFilename(url);

  if (!identifier && url) {
    if (localFromUrl) {
      identifier = localFromUrl;
    } else {
      const extracted = extractCloudinaryPublicId(url);
      if (extracted) identifier = extracted;
    }
  }

  if (!identifier) {
    throw new ApiError(400, 'Invalid file identifier', { code: 'INVALID_FILE_ID' });
  }

  const looksLocalUrl = Boolean(localFromUrl);
  const isSafeCloudinaryId = /^[a-zA-Z0-9/_-]+$/.test(identifier) && !identifier.includes('..');
  const looksCloudinary =
    hintedProvider === 'cloudinary' ||
    identifier.includes('/') ||
    /^https?:\/\/res\.cloudinary\.com\//i.test(url);

  // Explicit local deletion or flat local filename that exists on local disk
  if (hintedProvider === 'local' || looksLocalUrl) {
    if (!isFlatLocalFilename(identifier)) {
      throw new ApiError(400, 'Invalid local file identifier', { code: 'INVALID_FILE_ID' });
    }
    return deleteLocalFileByName(identifier);
  }

  if (!looksCloudinary && isFlatLocalFilename(identifier)) {
    const baseDir = path.resolve(storageConfig.localUploadsDir);
    const targetPath = path.resolve(baseDir, identifier);
    try {
      await fs.access(targetPath);
      return deleteLocalFileByName(identifier);
    } catch {
      // Not on local disk; fall through cleanly to Cloudinary check if configured
      const creds = await resolveActiveCloudinaryCredentials();
      if (!creds.configured) {
        throw new ApiError(404, 'Uploaded file not found', { code: 'FILE_NOT_FOUND' });
      }
    }
  }

  if (!isSafeCloudinaryId) {
    throw new ApiError(400, 'Invalid file identifier', { code: 'INVALID_FILE_ID' });
  }

  const creds = await resolveActiveCloudinaryCredentials();
  if (!creds.configured) {
    throw new ApiError(
      400,
      'Cloudinary is not configured to delete cloud media assets',
      { code: 'CLOUDINARY_NOT_CONFIGURED' }
    );
  }

  return destroyCloudinaryAsset(identifier, creds);
};
