import * as returnService from '../services/return.service.js';
import { ApiResponse } from '../utils/ApiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';

export const createReturn = asyncHandler(async (req, res) => {
  const returnRequest = await returnService.createReturnRequest(req.user, req.body);
  return ApiResponse.send(res, 201, 'Return request submitted successfully', {
    returnRequest,
  });
});

export const getMyReturns = asyncHandler(async (req, res) => {
  const result = await returnService.listReturns(req.query, req.user);
  return ApiResponse.send(
    res,
    200,
    'Customer returns retrieved successfully',
    { returns: result.returns },
    result.meta
  );
});

export const listReturns = asyncHandler(async (req, res) => {
  const result = await returnService.listReturns(req.query, req.user);
  return ApiResponse.send(
    res,
    200,
    'Returns retrieved successfully',
    { returns: result.returns },
    result.meta
  );
});

export const updateReturnStatus = asyncHandler(async (req, res) => {
  const returnRequest = await returnService.updateReturnStatus(
    req.params.id,
    req.body,
    req.user
  );
  return ApiResponse.send(res, 200, 'Return request status updated', { returnRequest });
});
