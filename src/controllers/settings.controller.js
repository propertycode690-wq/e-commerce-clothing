import * as cloudinaryService from '../services/cloudinary.service.js';
import * as settingsService from '../services/settings.service.js';
import { ApiResponse } from '../utils/ApiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';

export const getPublicSettings = asyncHandler(async (_req, res) => {
  const settings = await settingsService.getPublicSettings();
  return ApiResponse.send(res, 200, 'Public storefront settings retrieved', { settings });
});

export const getStoreSettings = asyncHandler(async (_req, res) => {
  const settings = await settingsService.getStoreSettings();
  return ApiResponse.send(res, 200, 'Store settings retrieved', { settings });
});

export const getEmailStatus = asyncHandler(async (_req, res) => {
  const emailConfigStatus = await settingsService.getAdminEmailStatus();
  return ApiResponse.send(res, 200, 'Email configuration status retrieved', { emailConfigStatus });
});

export const updateStoreSettings = asyncHandler(async (req, res) => {
  const settings = await settingsService.updateStoreSettings(req.body, req.user);
  return ApiResponse.send(res, 200, 'Store settings updated successfully', { settings });
});

export const getPaymentSettings = asyncHandler(async (_req, res) => {
  const settings = await settingsService.getPaymentSettings();
  return ApiResponse.send(res, 200, 'Payment settings retrieved', { settings });
});

export const updatePaymentSettings = asyncHandler(async (req, res) => {
  const settings = await settingsService.updatePaymentSettings(req.body, req.user);
  return ApiResponse.send(res, 200, 'Payment settings updated successfully', { settings });
});

export const getShippingSettings = asyncHandler(async (_req, res) => {
  const settings = await settingsService.getShippingSettings();
  return ApiResponse.send(res, 200, 'Shipping settings retrieved', { settings });
});

export const updateShippingSettings = asyncHandler(async (req, res) => {
  const settings = await settingsService.updateShippingSettings(req.body, req.user);
  return ApiResponse.send(res, 200, 'Shipping settings updated successfully', { settings });
});

export const upsertCourier = asyncHandler(async (req, res) => {
  const courier = await settingsService.upsertCourier(req.body);
  return ApiResponse.send(res, 200, 'Courier configuration saved', { courier });
});

export const getCloudinarySettings = asyncHandler(async (_req, res) => {
  const cloudinary = await cloudinaryService.getCloudinarySettingsStatus();
  return ApiResponse.send(res, 200, 'Cloudinary media storage status retrieved', { cloudinary });
});

export const updateCloudinarySettings = asyncHandler(async (req, res) => {
  const cloudinary = await cloudinaryService.updateCloudinarySettings(req.body, req.user);
  return ApiResponse.send(res, 200, 'Cloudinary media storage configuration saved', { cloudinary });
});

export const testCloudinaryConnection = asyncHandler(async (req, res) => {
  const result = await cloudinaryService.testCloudinaryConnection(req.body, req.user);
  return ApiResponse.send(res, 200, result.message, { result });
});
