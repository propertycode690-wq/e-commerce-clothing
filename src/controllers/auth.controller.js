import * as authService from '../services/auth.service.js';
import { ApiResponse } from '../utils/ApiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const getSessionMeta = (req) => ({
  userAgent: req.get('user-agent') || '',
  ipAddress: req.ip || '',
});

export const register = asyncHandler(async (req, res) => {
  const result = await authService.registerCustomer(req.body, getSessionMeta(req));

  res.cookie(
    authService.REFRESH_COOKIE_NAME,
    result.rawRefreshToken,
    authService.getRefreshCookieOptions(false, req)
  );

  return ApiResponse.send(
    res,
    201,
    'Account created successfully! ₹250 Welcome bonus added to your wallet.',
    {
      user: result.user,
      accessToken: result.accessToken,
    }
  );
});

export const login = asyncHandler(async (req, res) => {
  const result = await authService.loginUser(req.body, getSessionMeta(req));

  res.cookie(
    authService.REFRESH_COOKIE_NAME,
    result.rawRefreshToken,
    authService.getRefreshCookieOptions(result.rememberMe, req)
  );

  return ApiResponse.send(res, 200, 'Login successful', {
    user: result.user,
    accessToken: result.accessToken,
  });
});

export const refresh = asyncHandler(async (req, res) => {
  const rawToken = req.cookies?.[authService.REFRESH_COOKIE_NAME];
  const result = await authService.refreshSession(rawToken, getSessionMeta(req));

  res.cookie(
    authService.REFRESH_COOKIE_NAME,
    result.rawRefreshToken,
    authService.getRefreshCookieOptions(result.rememberMe, req)
  );

  return ApiResponse.send(res, 200, 'Session refreshed successfully', {
    user: result.user,
    accessToken: result.accessToken,
  });
});

export const getMe = asyncHandler(async (req, res) => {
  const user = await authService.getCurrentUser(req.user.id);
  return ApiResponse.send(res, 200, 'Authenticated user retrieved', { user });
});

export const logout = asyncHandler(async (req, res) => {
  const rawToken = req.cookies?.[authService.REFRESH_COOKIE_NAME];
  await authService.logoutSession(rawToken);

  res.clearCookie(
    authService.REFRESH_COOKIE_NAME,
    authService.getRefreshCookieOptions(false, req)
  );

  return ApiResponse.send(res, 200, 'Logged out successfully', null);
});

export const logoutAll = asyncHandler(async (req, res) => {
  await authService.logoutAllSessions(req.user.id);

  res.clearCookie(
    authService.REFRESH_COOKIE_NAME,
    authService.getRefreshCookieOptions(false, req)
  );

  return ApiResponse.send(res, 200, 'Logged out from all active sessions', null);
});

export const forgotPassword = asyncHandler(async (req, res) => {
  const status = await authService.requestPasswordReset(req.body.email);
  const message = status.emailDeliveryConfigured
    ? 'If an account with that email exists, password reset instructions have been sent.'
    : 'If an account with that email exists, a recovery token was generated. SMTP configuration is required to send emails.';

  return ApiResponse.send(res, 200, message, status);
});

export const resetPassword = asyncHandler(async (req, res) => {
  await authService.resetPasswordWithToken(req.body);

  res.clearCookie(
    authService.REFRESH_COOKIE_NAME,
    authService.getRefreshCookieOptions(false, req)
  );

  return ApiResponse.send(
    res,
    200,
    'Password updated successfully. Please sign in with your new password.',
    null
  );
});

export const demoLogin = asyncHandler(async (req, res) => {
  const result = await authService.loginDemoUser(req.body.role, getSessionMeta(req));

  res.cookie(
    authService.REFRESH_COOKIE_NAME,
    result.rawRefreshToken,
    authService.getRefreshCookieOptions(false, req)
  );

  return ApiResponse.send(res, 200, 'Demo login successful', {
    user: result.user,
    accessToken: result.accessToken,
  });
});
