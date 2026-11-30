import * as userService from '../services/user.service.js';
import * as walletService from '../services/wallet.service.js';
import { ApiResponse } from '../utils/ApiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';

export const getProfile = asyncHandler(async (req, res) => {
  const user = await userService.getOwnProfile(req.user.id);
  return ApiResponse.send(res, 200, 'Profile retrieved successfully', { user });
});

export const updateProfile = asyncHandler(async (req, res) => {
  const user = await userService.updateOwnProfile(req.user.id, req.body);
  return ApiResponse.send(res, 200, 'Profile updated successfully', { user });
});

export const changePassword = asyncHandler(async (req, res) => {
  await userService.changeOwnPassword(req.user.id, req.body);
  return ApiResponse.send(res, 200, 'Password changed successfully', null);
});

export const listAddresses = asyncHandler(async (req, res) => {
  const addresses = await userService.listOwnAddresses(req.user.id);
  return ApiResponse.send(res, 200, 'Addresses retrieved successfully', { addresses });
});

export const createAddress = asyncHandler(async (req, res) => {
  const address = await userService.createOwnAddress(req.user.id, req.body);
  return ApiResponse.send(res, 201, 'Address added successfully', { address });
});

export const updateAddress = asyncHandler(async (req, res) => {
  const address = await userService.updateOwnAddress(
    req.user.id,
    req.params.id,
    req.body
  );
  return ApiResponse.send(res, 200, 'Address updated successfully', { address });
});

export const deleteAddress = asyncHandler(async (req, res) => {
  await userService.deleteOwnAddress(req.user.id, req.params.id);
  return ApiResponse.send(res, 200, 'Address removed successfully', null);
});

export const setDefaultAddress = asyncHandler(async (req, res) => {
  const address = await userService.setOwnDefaultAddress(req.user.id, req.params.id);
  return ApiResponse.send(res, 200, 'Default address updated successfully', { address });
});

export const getWallet = asyncHandler(async (req, res) => {
  const wallet = await walletService.getWalletForUser(req.user.id);
  return ApiResponse.send(res, 200, 'Wallet retrieved successfully', { wallet });
});

export const listSavedPaymentMethods = asyncHandler(async (req, res) => {
  const methods = await walletService.listSavedPaymentMethods(req.user.id);
  return ApiResponse.send(res, 200, 'Saved payment methods retrieved', { methods });
});

export const addSavedPaymentMethod = asyncHandler(async (req, res) => {
  const method = await walletService.addSavedPaymentMethod(req.user.id, req.body);
  return ApiResponse.send(res, 201, 'Saved payment method added', { method });
});

export const setDefaultSavedPaymentMethod = asyncHandler(async (req, res) => {
  const method = await walletService.setDefaultSavedPaymentMethod(
    req.user.id,
    req.params.id
  );
  return ApiResponse.send(res, 200, 'Default payment method updated', { method });
});

export const deleteSavedPaymentMethod = asyncHandler(async (req, res) => {
  await walletService.deleteSavedPaymentMethod(req.user.id, req.params.id);
  return ApiResponse.send(res, 200, 'Saved payment method removed', null);
});
