import { PrismaClient } from '@prisma/client';
import { env } from './env.js';

const globalForPrisma = globalThis;

export const prisma =
  globalForPrisma.__laPrimoraPrisma ||
  new PrismaClient({
    log: env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
    transactionOptions: {
      maxWait: 10000,
      timeout: 30000,
    },
  });

if (env.NODE_ENV !== 'production') {
  globalForPrisma.__laPrimoraPrisma = prisma;
}

let lastConnectionError = null;

export const databaseConfig = {
  provider: 'mysql',
  orm: 'prisma',
  isConfigured: Boolean(env.DATABASE_URL),
};

export const connectDatabase = async () => {
  if (!env.DATABASE_URL) {
    lastConnectionError = 'DATABASE_URL is not configured';
    return { connected: false, error: lastConnectionError };
  }

  try {
    await prisma.$connect();
    await prisma.$queryRaw`SELECT 1`;
    lastConnectionError = null;
    return { connected: true, error: null };
  } catch (err) {
    lastConnectionError = err?.message?.split('\n').pop()?.trim() || 'Database connection failed';
    return { connected: false, error: lastConnectionError };
  }
};

export const disconnectDatabase = async () => {
  await prisma.$disconnect();
};

export const checkDatabaseHealth = async () => {
  if (!env.DATABASE_URL) {
    return {
      provider: databaseConfig.provider,
      orm: databaseConfig.orm,
      configured: false,
      connected: false,
      note: 'DATABASE_URL is not configured in .env',
    };
  }

  try {
    await prisma.$queryRaw`SELECT 1`;
    lastConnectionError = null;
    return {
      provider: databaseConfig.provider,
      orm: databaseConfig.orm,
      configured: true,
      connected: true,
    };
  } catch (err) {
    lastConnectionError = err?.message?.split('\n').pop()?.trim() || 'Database query failed';
    return {
      provider: databaseConfig.provider,
      orm: databaseConfig.orm,
      configured: true,
      connected: false,
      error: lastConnectionError,
    };
  }
};

export const getDatabaseStatus = () => ({
  provider: databaseConfig.provider,
  orm: databaseConfig.orm,
  configured: databaseConfig.isConfigured,
  connected: false,
  ...(lastConnectionError ? { error: lastConnectionError } : {}),
});

export default prisma;
