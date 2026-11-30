import * as adminService from '../services/admin.service.js';
import * as auditService from '../services/audit.service.js';
import * as rbacService from '../services/rbac.service.js';
import { ApiResponse } from '../utils/ApiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';

export const listUsers = asyncHandler(async (req, res) => {
  const result = await adminService.listAdminUsers(req.query);
  return ApiResponse.send(
    res,
    200,
    'Users retrieved successfully',
    { users: result.users },
    result.meta
  );
});

export const createUser = asyncHandler(async (req, res) => {
  const user = await adminService.createAdminUser(req.body);
  return ApiResponse.send(res, 201, 'User created successfully', { user });
});

export const updateUserRole = asyncHandler(async (req, res) => {
  const user = await adminService.updateUserRoleAndStatus(
    req.params.id,
    req.body,
    req.user
  );
  return ApiResponse.send(res, 200, 'User role and status updated successfully', {
    user,
  });
});

export const deleteUser = asyncHandler(async (req, res) => {
  await adminService.deleteAdminUser(req.params.id, req.user);
  return ApiResponse.send(res, 200, 'User removed successfully', null);
});

export const getRbac = asyncHandler(async (_req, res) => {
  const matrix = await rbacService.getRbacMatrix();
  return ApiResponse.send(res, 200, 'RBAC permission matrix retrieved', matrix);
});

export const updateRbac = asyncHandler(async (req, res) => {
  const matrix = await rbacService.updateRbacMatrix(req.body.permissionsMap);
  return ApiResponse.send(res, 200, 'RBAC permissions updated successfully', matrix);
});

export const getAuditLogs = asyncHandler(async (req, res) => {
  const result = await auditService.listAuditLogs(req.query);
  return ApiResponse.send(
    res,
    200,
    'Audit logs retrieved successfully',
    { logs: result.logs },
    result.meta
  );
});
