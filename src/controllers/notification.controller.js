import * as notificationService from '../services/notification.service.js';
import { ApiResponse } from '../utils/ApiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';

export const listNotifications = asyncHandler(async (req, res) => {
  const result = await notificationService.listUserNotifications(req.user, req.query);
  return ApiResponse.send(
    res,
    200,
    'Notifications retrieved successfully',
    {
      notifications: result.notifications,
      unreadCount: result.unreadCount,
    },
    result.meta
  );
});

export const markAsRead = asyncHandler(async (req, res) => {
  const notification = await notificationService.markNotificationRead(req.user, req.params.id);
  return ApiResponse.send(res, 200, 'Notification marked as read', { notification });
});

export const markAllAsRead = asyncHandler(async (req, res) => {
  const result = await notificationService.markAllNotificationsRead(req.user);
  return ApiResponse.send(res, 200, 'All notifications marked as read', result);
});
