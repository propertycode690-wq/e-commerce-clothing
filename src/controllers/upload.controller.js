import * as uploadService from '../services/upload.service.js';
import { ApiResponse } from '../utils/ApiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';

export const uploadSingleImage = asyncHandler(async (req, res) => {
  const files = req.file ? [req.file] : [];
  const uploaded = await uploadService.processUploadedFiles(files);
  return ApiResponse.send(res, 201, 'Image uploaded successfully', {
    file: uploaded[0],
  });
});

export const uploadMultipleImages = asyncHandler(async (req, res) => {
  const files = Array.isArray(req.files) ? req.files : [];
  const uploaded = await uploadService.processUploadedFiles(files);
  return ApiResponse.send(res, 201, 'Images uploaded successfully', {
    files: uploaded,
  });
});

export const deleteImage = asyncHandler(async (req, res) => {
  const publicId =
    req.params.publicId ||
    req.body?.publicId ||
    req.query?.publicId ||
    '';
  const result = await uploadService.deleteUploadedFile(publicId, {
    url: req.body?.url || req.query?.url,
    storageProvider: req.body?.storageProvider || req.query?.storageProvider,
  });
  return ApiResponse.send(res, 200, 'Uploaded image deleted', result);
});
