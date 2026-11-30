import * as paymentService from '../services/payment.service.js';
import { ApiResponse } from '../utils/ApiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';

export const createRazorpayOrder = asyncHandler(async (req, res) => {
  const result = await paymentService.createRazorpayOrder(req.body.orderId, req.user);
  return ApiResponse.send(res, 201, 'Razorpay order created', result);
});

export const verifyRazorpayPayment = asyncHandler(async (req, res) => {
  const result = await paymentService.verifyRazorpayPayment(req.body, req.user);
  return ApiResponse.send(res, 200, 'Payment verified successfully', result);
});

export const handleRazorpayWebhook = asyncHandler(async (req, res) => {
  const signature = req.get('x-razorpay-signature');
  const result = await paymentService.handleRazorpayWebhook(req.body, signature);
  return ApiResponse.send(res, 200, 'Webhook processed', result);
});

export const getOrderPayments = asyncHandler(async (req, res) => {
  const result = await paymentService.getOrderPayments(req.params.orderId, req.user);
  return ApiResponse.send(res, 200, 'Order payment details retrieved', result);
});

export const submitUpiReference = asyncHandler(async (req, res) => {
  const result = await paymentService.submitUpiReference(
    req.params.orderId,
    req.body,
    req.user
  );
  return ApiResponse.send(
    res,
    200,
    'UPI transaction reference submitted for verification',
    result
  );
});

export const verifyUpiPayment = asyncHandler(async (req, res) => {
  const result = await paymentService.verifyUpiPayment(
    req.params.orderId,
    req.body,
    req.user
  );
  return ApiResponse.send(res, 200, 'UPI payment verified and order confirmed', result);
});

export const rejectUpiPayment = asyncHandler(async (req, res) => {
  const result = await paymentService.rejectUpiPayment(
    req.params.orderId,
    req.body,
    req.user
  );
  return ApiResponse.send(res, 200, 'UPI payment claim rejected', result);
});

export const createRefund = asyncHandler(async (req, res) => {
  const refund = await paymentService.createOrderRefund(
    req.params.orderId,
    req.body,
    req.user
  );
  return ApiResponse.send(res, 201, 'Refund processed successfully', { refund });
});
