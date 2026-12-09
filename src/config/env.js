import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(5050),
  FRONTEND_URL: z.string().default('http://localhost:3000'),
  SITE_URL: z.string().optional().default('https://laprimora.in'),
  CORS_ORIGINS: z.string().optional().default(''),

  DATABASE_URL: z.string().optional().default(''),

  JWT_ACCESS_SECRET: z.string().optional().default(''),
  JWT_REFRESH_SECRET: z.string().optional().default(''),
  JWT_ACCESS_EXPIRES_IN: z.string().optional().default('15m'),
  JWT_REFRESH_EXPIRES_IN: z.string().optional().default('7d'),
  COOKIE_DOMAIN: z.string().optional().default(''),
  COOKIE_SAME_SITE: z.enum(['lax', 'strict', 'none', '']).optional().default(''),

  RAZORPAY_KEY_ID: z.string().optional().default(''),
  RAZORPAY_KEY_SECRET: z.string().optional().default(''),

  CLOUDINARY_CLOUD_NAME: z.string().trim().optional().default(''),
  CLOUDINARY_API_KEY: z.string().trim().optional().default(''),
  CLOUDINARY_API_SECRET: z.string().trim().optional().default(''),
  CLOUDINARY_FOLDER: z
    .string()
    .trim()
    .optional()
    .default('la-primora')
    .transform((v) => (v ? v.replace(/^\/+|\/+$/g, '') : 'la-primora')),

  EMAIL_HOST: z.string().optional().default(''),
  EMAIL_PORT: z.string().optional().default(''),
  EMAIL_USER: z.string().optional().default(''),
  EMAIL_PASSWORD: z.string().optional().default(''),
  EMAIL_FROM: z.string().optional().default(''),
  EMAIL_FROM_NAME: z.string().optional().default('La Primorà'),

  SMTP_HOST: z.string().optional().default(''),
  SMTP_PORT: z.string().optional().default(''),
  SMTP_USER: z.string().optional().default(''),
  SMTP_PASSWORD: z.string().optional().default(''),
  SMTP_FROM_EMAIL: z.string().optional().default(''),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

if (parsed.data.NODE_ENV === 'production') {
  const missing = [];
  if (!parsed.data.DATABASE_URL) missing.push('DATABASE_URL');
  if (!parsed.data.FRONTEND_URL) missing.push('FRONTEND_URL');
  if (!parsed.data.JWT_ACCESS_SECRET || parsed.data.JWT_ACCESS_SECRET.length < 32) {
    missing.push('JWT_ACCESS_SECRET (min 32 chars)');
  }
  if (!parsed.data.JWT_REFRESH_SECRET || parsed.data.JWT_REFRESH_SECRET.length < 32) {
    missing.push('JWT_REFRESH_SECRET (min 32 chars)');
  }
  if (missing.length > 0) {
    console.error('Missing mandatory production environment variables:', missing.join(', '));
    process.exit(1);
  }
}

const cloudinaryRequiredKeys = [
  'CLOUDINARY_CLOUD_NAME',
  'CLOUDINARY_API_KEY',
  'CLOUDINARY_API_SECRET',
];
const presentCloudinaryKeys = cloudinaryRequiredKeys.filter((k) => Boolean(parsed.data[k]));
const missingCloudinaryKeys = cloudinaryRequiredKeys.filter((k) => !parsed.data[k]);
const isCloudinaryConfigured = missingCloudinaryKeys.length === 0;
const isCloudinaryIncomplete =
  presentCloudinaryKeys.length > 0 && missingCloudinaryKeys.length > 0;

if (isCloudinaryIncomplete) {
  const msg = `Incomplete Cloudinary configuration. Missing: ${missingCloudinaryKeys.join(', ')}`;
  if (parsed.data.NODE_ENV === 'production') {
    console.error(msg);
    process.exit(1);
  } else if (parsed.data.NODE_ENV !== 'test') {
    console.warn(`[Env Warning] ${msg}`);
  }
}

export const cloudinaryEnvStatus = Object.freeze({
  configured: isCloudinaryConfigured,
  incomplete: isCloudinaryIncomplete,
  missingKeys: Object.freeze(missingCloudinaryKeys),
  folder: parsed.data.CLOUDINARY_FOLDER,
});

export const env = Object.freeze(parsed.data);
export default env;
