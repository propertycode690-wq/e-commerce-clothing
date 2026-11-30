import * as supportService from '../services/support.service.js';
import { ApiResponse } from '../utils/ApiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';

export const submitContact = asyncHandler(async (req, res) => {
  const ticket = await supportService.submitContactRequest(req.body, req.user);
  return ApiResponse.send(res, 201, 'Support request submitted', { ticket });
});

export const subscribeNewsletter = asyncHandler(async (req, res) => {
  const subscriber = await supportService.subscribeNewsletter(req.body.email);
  return ApiResponse.send(
    res,
    201,
    'Subscribed to La Primorà newsletter! Use code WELCOME10 on your first order.',
    { subscriber }
  );
});

export const listTickets = asyncHandler(async (req, res) => {
  const result = await supportService.listTickets(req.user, req.query);
  return ApiResponse.send(
    res,
    200,
    'Support tickets retrieved',
    { tickets: result.tickets },
    result.meta
  );
});

export const getTicketById = asyncHandler(async (req, res) => {
  const ticket = await supportService.getTicketById(req.params.id, req.user);
  return ApiResponse.send(res, 200, 'Ticket retrieved successfully', { ticket });
});

export const addTicketMessage = asyncHandler(async (req, res) => {
  const message = await supportService.addTicketMessage(
    req.params.id,
    req.user,
    req.body.message
  );
  return ApiResponse.send(res, 201, 'Message sent', { message });
});

export const updateTicket = asyncHandler(async (req, res) => {
  const ticket = await supportService.updateTicket(req.params.id, req.body);
  return ApiResponse.send(res, 200, 'Ticket updated successfully', { ticket });
});
