import { getCloudinaryStatus, verifyCloudinaryConnection } from '../config/cloudinary.js';
import { storageConfig } from '../config/storage.js';
import * as mediaLifecycleService from '../services/mediaLifecycle.service.js';
import * as uploadService from '../services/upload.service.js';
import { ApiResponse } from '../utils/ApiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const extractFolderScope = (req) =>
  req.body?.folder || req.query?.folder || req.body?.entityType || req.query?.entityType || 'general';

export const getUploadStatus = asyncHandler(async (req, res) => {
  const status = getCloudinaryStatus();
  const shouldPing = req.query?.ping === 'true' || req.query?.ping === '1';
  const ping = shouldPing ? await verifyCloudinaryConnection() : null;

  return ApiResponse.send(res, 200, 'Upload storage status retrieved', {
    storage: {
      primaryProvider: 'cloudinary',
      ...status,
      maxFileSizeBytes: storageConfig.maxFileSizeBytes,
      maxFilesPerRequest: storageConfig.maxFilesPerRequest,
      allowedMimeTypes: storageConfig.allowedMimeTypes,
      ...(ping ? { connectivity: ping } : {}),
    },
  });
});

export const uploadSingleImage = asyncHandler(async (req, res) => {
  const files = req.file ? [req.file] : [];
  const uploaded = await uploadService.processUploadedFiles(files, {
    folder: extractFolderScope(req),
  });
  return ApiResponse.send(res, 201, 'Image uploaded successfully', {
    file: uploaded[0],
  });
});

export const uploadMultipleImages = asyncHandler(async (req, res) => {
  const files = Array.isArray(req.files) ? req.files : [];
  const uploaded = await uploadService.processUploadedFiles(files, {
    folder: extractFolderScope(req),
  });
  return ApiResponse.send(res, 201, 'Images uploaded successfully', {
    files: uploaded,
  });
});

export const deleteImageByBody = asyncHandler(async (req, res) => {
  const result = await uploadService.deleteMediaAsset(req.body || {});
  const message = result.skipped
    ? 'Asset is currently in use and was not deleted'
    : 'Uploaded image deleted';
  return ApiResponse.send(res, 200, message, result);
});

export const deleteImage = asyncHandler(async (req, res) => {
  const rawId = decodeURIComponent(String(req.params.publicId || ''));
  const result = rawId.includes('/')
    ? await uploadService.deleteMediaAsset({ publicId: rawId, storageProvider: 'cloudinary' })
    : await uploadService.deleteUploadedFile(rawId);
  return ApiResponse.send(res, 200, 'Uploaded image deleted', result);
});

export const listCleanupTasks = asyncHandler(async (req, res) => {
  const tasks = await mediaLifecycleService.listMediaCleanupTasks({
    status: req.query?.status || null,
    limit: req.query?.limit,
  });
  return ApiResponse.send(res, 200, 'Media cleanup tasks retrieved', { tasks });
});

export const retryCleanupTasks = asyncHandler(async (req, res) => {
  const summary = await mediaLifecycleService.retryMediaCleanupTasks({
    includeFailed: req.body?.includeFailed !== false,
    limit: req.body?.limit || 25,
  });
  return ApiResponse.send(res, 200, 'Media cleanup retry processed', summary);
});
