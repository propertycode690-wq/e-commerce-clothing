import * as customerService from '../services/customer.service.js';
import { ApiResponse } from '../utils/ApiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';

export const listCustomers = asyncHandler(async (req, res) => {
  const result = await customerService.listCustomers(req.query);
  return ApiResponse.send(
    res,
    200,
    'Customers retrieved successfully',
    { customers: result.customers },
    result.meta
  );
});

export const getSegments = asyncHandler(async (_req, res) => {
  const segments = await customerService.getCustomerSegmentsSummary();
  return ApiResponse.send(res, 200, 'Customer segments retrieved', { segments });
});

export const getCustomerById = asyncHandler(async (req, res) => {
  const customer = await customerService.getCustomerById(req.params.id);
  return ApiResponse.send(res, 200, 'Customer details retrieved', { customer });
});

export const createCustomer = asyncHandler(async (req, res) => {
  const customer = await customerService.createCustomerByAdmin(req.body, req.user);
  return ApiResponse.send(res, 201, 'Customer created successfully', { customer });
});

export const updateCustomer = asyncHandler(async (req, res) => {
  const customer = await customerService.updateCustomerProfileByAdmin(req.params.id, req.body);
  return ApiResponse.send(res, 200, 'Customer updated successfully', { customer });
});
