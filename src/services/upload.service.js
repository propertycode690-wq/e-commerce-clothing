import fs from 'node:fs/promises';
import path from 'node:path';
import { storageConfig } from '../config/storage.js';
import { ApiError } from '../utils/ApiError.js';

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

export const processUploadedFiles = async (files = []) => {
  if (!Array.isArray(files) || files.length === 0) {
    throw new ApiError(400, 'No image file provided', { code: 'NO_FILE_UPLOADED' });
  }

  const results = [];

  try {
    for (const file of files) {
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

      results.push({
        publicId: file.filename,
        url: `/uploads/${file.filename}`,
        originalName: file.originalname,
        mimeType: file.mimetype,
        size: file.size,
        storageProvider: storageConfig.cloudinaryConfigured ? 'local' : 'local',
      });
    }
    return results;
  } catch (err) {
    await Promise.all(files.map((f) => safeUnlink(f.path)));
    throw err;
  }
};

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
    return { deleted: true, publicId: cleanName };
  } catch {
    throw new ApiError(404, 'Uploaded file not found', { code: 'FILE_NOT_FOUND' });
  }
};
