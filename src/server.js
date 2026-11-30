import http from 'node:http';
import app from './app.js';
import { env } from './config/env.js';
import { connectDatabase, disconnectDatabase } from './config/database.js';
import { ensureDefaultPermissions } from './services/rbac.service.js';

const server = http.createServer(app);

const startServer = async () => {
  const dbResult = await connectDatabase();
  if (dbResult.connected) {
    console.log('[La Primora API] Connected to MySQL database via Prisma');
    try {
      await ensureDefaultPermissions();
    } catch (err) {
      console.warn('[La Primora API] Could not initialize default RBAC permissions:', err?.message);
    }
  } else {
    console.warn(`[La Primora API] MySQL connection warning: ${dbResult.error}`);
  }

  server.listen(env.PORT, () => {
    console.log(
      `[La Primora API] Running in ${env.NODE_ENV} mode on http://localhost:${env.PORT}`
    );
    console.log('[La Primora API] Health check available at GET /api/health');
  });
};

const shutdown = async (signal) => {
  console.log(`[La Primora API] Received ${signal}. Shutting down gracefully...`);
  try {
    await disconnectDatabase();
  } catch (err) {
    console.error('[La Primora API] Error disconnecting Prisma:', err);
  }

  server.close((err) => {
    if (err) {
      console.error('[La Primora API] Error during server shutdown:', err);
      process.exit(1);
    }
    process.exit(0);
  });
};

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

startServer();
