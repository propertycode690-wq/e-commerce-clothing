import * as marketingService from '../services/marketing.service.js';
import { ApiResponse } from '../utils/ApiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';

export const listCampaigns = asyncHandler(async (_req, res) => {
  const campaigns = await marketingService.listCampaigns();
  return ApiResponse.send(res, 200, 'Campaigns retrieved successfully', { campaigns });
});

export const createCampaign = asyncHandler(async (req, res) => {
  const campaign = await marketingService.createCampaign(req.body);
  return ApiResponse.send(res, 201, 'Campaign created successfully', { campaign });
});

export const updateCampaign = asyncHandler(async (req, res) => {
  const campaign = await marketingService.updateCampaign(req.params.id, req.body);
  return ApiResponse.send(res, 200, 'Campaign updated successfully', { campaign });
});

export const deleteCampaign = asyncHandler(async (req, res) => {
  await marketingService.deleteCampaign(req.params.id);
  return ApiResponse.send(res, 200, 'Campaign deleted successfully', null);
});

export const listActiveFlashSales = asyncHandler(async (_req, res) => {
  const flashSales = await marketingService.listActiveFlashSales();
  return ApiResponse.send(res, 200, 'Active flash sales retrieved', { flashSales });
});

export const listAllFlashSales = asyncHandler(async (_req, res) => {
  const flashSales = await marketingService.listAllFlashSales();
  return ApiResponse.send(res, 200, 'Flash sales retrieved', { flashSales });
});

export const createFlashSale = asyncHandler(async (req, res) => {
  const flashSale = await marketingService.createFlashSale(req.body);
  return ApiResponse.send(res, 201, 'Flash sale created successfully', { flashSale });
});

export const updateFlashSale = asyncHandler(async (req, res) => {
  const flashSale = await marketingService.updateFlashSale(req.params.id, req.body);
  return ApiResponse.send(res, 200, 'Flash sale updated successfully', { flashSale });
});

export const deleteFlashSale = asyncHandler(async (req, res) => {
  await marketingService.deleteFlashSale(req.params.id);
  return ApiResponse.send(res, 200, 'Flash sale deleted successfully', null);
});

export const addFlashSaleItem = asyncHandler(async (req, res) => {
  const flashSale = await marketingService.upsertFlashSaleItem(req.params.id, req.body);
  return ApiResponse.send(res, 200, 'Product added to flash sale', { flashSale });
});

export const removeFlashSaleItem = asyncHandler(async (req, res) => {
  await marketingService.removeFlashSaleItem(req.params.id, req.params.productId);
  return ApiResponse.send(res, 200, 'Product removed from flash sale', null);
});

export const listAffiliates = asyncHandler(async (_req, res) => {
  const affiliates = await marketingService.listAffiliates();
  return ApiResponse.send(res, 200, 'Affiliates retrieved successfully', { affiliates });
});

export const createAffiliate = asyncHandler(async (req, res) => {
  const affiliate = await marketingService.createAffiliate(req.body);
  return ApiResponse.send(res, 201, 'Affiliate created successfully', { affiliate });
});

export const updateAffiliate = asyncHandler(async (req, res) => {
  const affiliate = await marketingService.updateAffiliate(req.params.id, req.body);
  return ApiResponse.send(res, 200, 'Affiliate updated successfully', { affiliate });
});

export const createAffiliatePayout = asyncHandler(async (req, res) => {
  const payout = await marketingService.createAffiliatePayout(
    req.params.id,
    req.body,
    req.user
  );
  return ApiResponse.send(res, 201, 'Affiliate payout processed', { payout });
});
