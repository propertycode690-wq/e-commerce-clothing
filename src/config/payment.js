import { env } from './env.js';

/**
 * Payment gateway configuration placeholder (Razorpay).
 * External SDK initialization is deferred until the payment integration phase.
 */
export const paymentConfig = {
  provider: 'razorpay',
  currency: 'INR',
  isConfigured: Boolean(env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET),
  keyId: env.RAZORPAY_KEY_ID || null,
};

export default paymentConfig;
