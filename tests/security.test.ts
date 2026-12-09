import { tenantCredentials } from './tenantCredentials';
import { describe, it, expect } from 'vitest';
import request from 'supertest';
import app from '../src/app';

describe('Security & Resilience Auditing Tests', () => {
  it('should reject invalid or malicious input payloads with HTTP 400 Bad Request', async () => {
    const res = await request(app)
      .post('/generate')
      .set('Authorization', tenantCredentials('validation'))
      .send({
        tenantId: '', // Invalid empty tenantId
        inputTokens: -500, // Invalid negative tokens count
      });

    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
    expect(res.body.error).toBe('VALIDATION_ERROR');
  });

  it('requires authentication for tenant routes and rejects access to a different tenant', async () => {
    expect((await request(app).get('/usage')).status).toBe(401);
    for (const route of [
      request(app).get('/usage').query({ tenantId: 'other-account' }),
      request(app).post('/generate').send({ tenantId: 'other-account' }),
      request(app).post('/checkout/session').send({ tenantId: 'other-account' }),
    ]) {
      const result = await route.set('Authorization', tenantCredentials('my-account'));
      expect(result.status).toBe(403);
    }
  });

  it('should include Helmet HTTP security headers on all responses', async () => {
    const res = await request(app).get('/');

    expect(res.headers['x-dns-prefetch-control']).toBe('off');
    expect(res.headers['x-frame-options']).toBe('SAMEORIGIN');
    expect(res.headers['strict-transport-security']).toBeDefined();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });
});
