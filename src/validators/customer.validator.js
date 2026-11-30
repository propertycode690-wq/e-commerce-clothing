import { z } from 'zod';
import { CUSTOMER_SEGMENTS } from '../utils/constants.js';

export const customerIdParamSchema = {
  params: z.object({
    id: z.string().trim().min(1),
  }),
};

export const createCustomerSchema = {
  body: z.object({
    name: z.string().trim().min(2, 'Customer name is required').max(120),
    email: z.string().trim().email('Valid email address is required'),
    phone: z.string().trim().min(7).max(20).optional().or(z.literal('')),
    city: z.string().trim().max(80).optional().or(z.literal('')),
    segment: z.enum([...CUSTOMER_SEGMENTS, 'At_Risk']).optional().default('New'),
    notes: z.string().trim().max(1000).optional(),
  }),
};

export const listCustomersQuerySchema = {
  query: z.object({
    page: z.coerce.number().int().positive().optional(),
    limit: z.coerce.number().int().positive().max(100).optional(),
    search: z.string().trim().optional(),
    segment: z.enum([...CUSTOMER_SEGMENTS, 'At_Risk', 'All']).optional(),
  }),
};

export const updateCustomerSchema = {
  params: z.object({
    id: z.string().trim().min(1),
  }),
  body: z.object({
    name: z.string().trim().min(2).max(120).optional(),
    phone: z.string().trim().min(7).max(20).optional(),
    city: z.string().trim().max(80).optional(),
    segment: z.enum([...CUSTOMER_SEGMENTS, 'At_Risk']).optional(),
    notes: z.string().trim().max(1000).optional(),
  }),
};
