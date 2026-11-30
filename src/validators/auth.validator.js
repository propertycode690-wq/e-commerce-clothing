import { z } from 'zod';

const strongPasswordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .max(128, 'Password must be at most 128 characters')
  .refine(
    (val) => /[A-Za-z]/.test(val) && /\d/.test(val),
    'Password must include at least one letter and one number'
  );

const normalizedEmailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .email('Valid email is required');

export const registerSchema = {
  body: z
    .object({
      name: z.string().trim().min(2, 'Name must be at least 2 characters').max(120),
      email: normalizedEmailSchema,
      password: strongPasswordSchema,
      phone: z.string().trim().min(7).max(20).optional().or(z.literal('')),
      city: z.string().trim().max(80).optional().or(z.literal('')),
      address: z.string().trim().max(255).optional().or(z.literal('')),
      gender: z.string().trim().max(30).optional(),
      genderPreference: z.string().trim().max(30).optional(),
    })
    .strict()
    .transform((data) => ({
      ...data,
      phone: data.phone || undefined,
      city: data.city || undefined,
      address: data.address || undefined,
      genderPreference: data.genderPreference || data.gender || undefined,
    })),
};

export const loginSchema = {
  body: z
    .object({
      email: normalizedEmailSchema.optional(),
      password: z.string().min(1, 'Password is required').optional(),
      role: z.enum(['Admin', 'Customer']).optional(),
      rememberMe: z.boolean().optional(),
    })
    .superRefine((data, ctx) => {
      const hasRole = Boolean(data.role);
      const hasCredentials = data.email !== undefined || data.password !== undefined;
      if (hasRole && !hasCredentials) {
        return;
      }
      if (!data.email) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['email'],
          message: 'Valid email is required',
        });
      }
      if (!data.password) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['password'],
          message: 'Password is required',
        });
      }
    }),
};

export const refreshTokenSchema = {
  body: z.object({}).optional().default({}),
};

export const forgotPasswordSchema = {
  body: z.object({
    email: normalizedEmailSchema,
  }),
};

export const resetPasswordSchema = {
  body: z.object({
    token: z.string().trim().min(1, 'Reset token is required'),
    newPassword: strongPasswordSchema,
  }),
};

export const demoLoginSchema = {
  body: z.object({
    role: z.enum(['Admin', 'Customer']),
  }),
};
