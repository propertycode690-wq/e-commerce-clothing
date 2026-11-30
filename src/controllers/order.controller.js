import * as orderService from '../services/order.service.js';
import { ApiResponse } from '../utils/ApiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';

export const createOrder = asyncHandler(async (req, res) => {
  const order = await orderService.createOrder(
    req.user,
    req.body,
    req.get('idempotency-key') || null
  );
  return ApiResponse.send(res, 201, 'Order placed successfully', { order });
});

export const getMyOrders = asyncHandler(async (req, res) => {
  const result = await orderService.getMyOrders(req.user.id, req.query);
  return ApiResponse.send(
    res,
    200,
    'Customer orders retrieved successfully',
    { orders: result.orders },
    result.meta
  );
});

export const listOrders = asyncHandler(async (req, res) => {
  const result = await orderService.listAllOrders(req.query);
  return ApiResponse.send(
    res,
    200,
    'Orders retrieved successfully',
    { orders: result.orders, statusCounts: result.statusCounts },
    result.meta
  );
});

export const getOrderById = asyncHandler(async (req, res) => {
  const order = await orderService.getOrderById(req.params.id, req.user);
  return ApiResponse.send(res, 200, 'Order retrieved successfully', { order });
});

export const updateOrderStatus = asyncHandler(async (req, res) => {
  const order = await orderService.updateOrderStatus(req.params.id, req.body, req.user);
  return ApiResponse.send(res, 200, 'Order status updated successfully', { order });
});

export const cancelOrder = asyncHandler(async (req, res) => {
  const order = await orderService.cancelOrder(req.params.id, req.body.reason, req.user);
  return ApiResponse.send(res, 200, 'Order cancelled successfully', { order });
});

export const getOrderInvoice = asyncHandler(async (req, res) => {
  const invoice = await orderService.getOrderInvoice(req.params.id, req.user);
  return ApiResponse.send(res, 200, 'Invoice retrieved successfully', { invoice });
});
