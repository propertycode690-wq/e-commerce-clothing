import { z } from 'zod';
import { ROLES } from '../utils/constants.js';
import { ALL_ROLES, RBAC_BY_PATH } from '../utils/rbac.js';

const strongPasswordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .max(128, 'Password must be at most 128 characters')
  .refine(
    (val) => /[A-Za-z]/.test(val) && /\d/.test(val),
    'Password must include at least one letter and one number'
  );

export const updateProfileSchema = {
  body: z.object({
    name: z.string().trim().min(2).max(120).optional(),
    phone: z.string().trim().min(7).max(20).optional().nullable(),
    avatarUrl: z.string().trim().url().optional().nullable(),
    genderPreference: z.string().trim().max(30).optional().nullable(),
    birthday: z.coerce.date().optional().nullable(),
  }),
};

export const changePasswordSchema = {
  body: z.object({
    currentPassword: z.string().min(1, 'Current password is required'),
    newPassword: strongPasswordSchema,
  }),
};

export const createAddressSchema = {
  body: z.object({
    recipientName: z.string().trim().min(2).max(120),
    phone: z.string().trim().min(7).max(20),
    type: z.enum(['Home', 'Work', 'Other']).default('Home'),
    house: z.string().trim().min(1).max(200),
    street: z.string().trim().min(2).max(255),
    landmark: z.string().trim().max(150).optional(),
    city: z.string().trim().min(2).max(100),
    state: z.string().trim().min(2).max(100),
    pincode: z.string().trim().min(4).max(10),
    country: z.string().trim().min(2).max(80).default('India'),
    isDefault: z.boolean().optional(),
  }),
};

export const updateAddressSchema = {
  params: z.object({
    id: z.string().trim().min(1),
  }),
  body: createAddressSchema.body.partial(),
};

export const addressIdParamSchema = {
  params: z.object({
    id: z.string().trim().min(1),
  }),
};

export const listAdminUsersQuerySchema = {
  query: z.object({
    page: z.coerce.number().int().positive().optional(),
    limit: z.coerce.number().int().positive().max(100).optional(),
    search: z.string().trim().optional(),
    role: z.enum(ALL_ROLES).optional(),
    status: z.enum(['Active', 'Suspended', 'Inactive']).optional(),
    sortBy: z.enum(['createdAt', 'name', 'email', 'role', 'status']).optional(),
    sortOrder: z.enum(['asc', 'desc']).optional(),
  }),
};

export const createStaffUserSchema = {
  body: z.object({
    name: z.string().trim().min(2).max(120),
    email: z.string().trim().toLowerCase().email('Valid email is required'),
    password: strongPasswordSchema,
    role: z.enum([ROLES.ADMIN, ROLES.MANAGER, ROLES.STAFF, ROLES.CUSTOMER]),
    status: z.enum(['Active', 'Suspended', 'Inactive']).optional().default('Active'),
    phone: z.string().trim().min(7).max(20).optional().or(z.literal('')),
    department: z.string().trim().max(100).optional().or(z.literal('')),
  }),
};

export const updateUserRoleSchema = {
  params: z.object({
    id: z.string().trim().min(1),
  }),
  body: z
    .object({
      role: z.enum(ALL_ROLES).optional(),
      status: z.enum(['Active', 'Suspended', 'Inactive']).optional(),
      department: z.string().trim().max(100).optional(),
    })
    .refine(
      (data) =>
        data.role !== undefined ||
        data.status !== undefined ||
        data.department !== undefined,
      'At least one of role, status, or department is required'
    ),
};

export const userIdParamSchema = {
  params: z.object({
    id: z.string().trim().min(1),
  }),
};

export const updateRbacSchema = {
  body: z
    .object({
      permissionsMap: z.record(
        z.string().refine((path) => Boolean(RBAC_BY_PATH[path]), {
          message: 'Unknown RBAC function path',
        }),
        z.array(z.enum(ALL_ROLES))
      ),
    })
    .refine(
      (data) => Object.keys(data.permissionsMap).length > 0,
      'permissionsMap must not be empty'
    ),
};
