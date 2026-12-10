import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import morgan from 'morgan';
import { env } from './config/env.js';
import { createCorsOptions } from './config/cors.js';
import { storageConfig } from './config/storage.js';
import { apiRateLimiter } from './middlewares/rateLimit.middleware.js';
import { notFoundHandler } from './middlewares/notFound.middleware.js';
import { errorHandler } from './middlewares/error.middleware.js';
import apiRoutes from './routes/index.js';

// Centralized CORS allowed frontend URLs — add as many origins as needed here
export const ALLOWED_CORS_ORIGINS = [
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'https://hilarious-brioche-26cdb0.netlify.app',
  'https://laprimora.in',
  'https://www.laprimora.in',
  'https://laprimora.netlify.app'
];

const app = express();

app.disable('x-powered-by');
if (env.NODE_ENV === 'production') {
  // Trust first HTTPS reverse proxy (Nginx / Cloudflare / Caddy / platform LB)
  app.set('trust proxy', 1);
}
app.use(
  helmet({
    crossOriginResourcePolicy: { policy: 'cross-origin' },
  })
);
app.use(cors(createCorsOptions(ALLOWED_CORS_ORIGINS)));
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true, limit: '2mb' }));
app.use(cookieParser());

if (env.NODE_ENV !== 'test') {
  app.use(morgan('dev'));
}

app.use('/uploads', express.static(storageConfig.localUploadsDir));
app.use('/api', apiRateLimiter, apiRoutes);

app.use(notFoundHandler);
app.use(errorHandler);

export default app;
