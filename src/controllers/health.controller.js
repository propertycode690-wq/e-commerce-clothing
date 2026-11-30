import { env } from '../config/env.js';
import { checkDatabaseHealth } from '../config/database.js';
import { ApiResponse } from '../utils/ApiResponse.js';

export const getHealth = async (_req, res) => {
  const database = await checkDatabaseHealth();

  return ApiResponse.send(res, 200, 'Server is running successfully', {
    status: 'OK',
    environment: env.NODE_ENV,
    uptimeSeconds: Math.floor(process.uptime()),
    timestamp: new Date().toISOString(),
    database,
  });
};
