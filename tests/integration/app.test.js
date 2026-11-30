import request from 'supertest';
import { describe, expect, it } from 'vitest';
import app from '../../src/app.js';

describe('Express app foundation', () => {
  it('GET /api/health returns 200 with server and database metadata', async () => {
    const res = await request(app).get('/api/health');

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.message).toBe('Server is running successfully');
    expect(res.body.data.status).toBe('OK');
    expect(res.body.data.database).toMatchObject({
      provider: 'mysql',
      orm: 'prisma',
    });
    expect(typeof res.body.data.database.configured).toBe('boolean');
    expect(typeof res.body.data.database.connected).toBe('boolean');
  });

  it('GET /api/products returns 200 with paginated catalog response', async () => {
    const res = await request(app).get('/api/products');

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(Array.isArray(res.body.data.products)).toBe(true);
  });

  it('returns 422 VALIDATION_ERROR when request payload fails Zod validation', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: 'not-an-email', password: '' });

    expect(res.status).toBe(422);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('returns 401 when protected endpoint is called without token', async () => {
    const res = await request(app).get('/api/orders/my-orders');

    expect(res.status).toBe(401);
    expect(res.body.success).toBe(false);
  });

  it('returns 404 ROUTE_NOT_FOUND for unknown routes', async () => {
    const res = await request(app).get('/api/non-existent-endpoint');

    expect(res.status).toBe(404);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe('ROUTE_NOT_FOUND');
  });

  it('handles malformed JSON payload with 400 INVALID_JSON', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .set('Content-Type', 'application/json')
      .send('{"email": "broken');

    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe('INVALID_JSON');
  });

  it('allows configured frontend CORS origin and rejects unknown origins', async () => {
    const allowedRes = await request(app)
      .get('/api/health')
      .set('Origin', 'http://localhost:3000');

    expect(allowedRes.status).toBe(200);
    expect(allowedRes.headers['access-control-allow-origin']).toBe(
      'http://localhost:3000'
    );

    const netlifyPreflightRes = await request(app)
      .options('/api/auth/login')
      .set('Origin', 'https://la-primora.netlify.app')
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'content-type,authorization');

    expect(netlifyPreflightRes.status).toBe(204);
    expect(netlifyPreflightRes.headers['access-control-allow-origin']).toBe(
      'https://la-primora.netlify.app'
    );
    expect(netlifyPreflightRes.headers['access-control-allow-credentials']).toBe('true');

    const netlifyGetRes = await request(app)
      .get('/api/settings/public')
      .set('Origin', 'https://la-primora.netlify.app');

    expect(netlifyGetRes.status).toBe(200);
    expect(netlifyGetRes.headers['access-control-allow-origin']).toBe(
      'https://la-primora.netlify.app'
    );
    expect(netlifyGetRes.headers['access-control-allow-credentials']).toBe('true');

    const blockedRes = await request(app)
      .get('/api/health')
      .set('Origin', 'https://unauthorized-origin.example');

    expect(blockedRes.status).toBe(403);
    expect(blockedRes.body.success).toBe(false);
  });
});
