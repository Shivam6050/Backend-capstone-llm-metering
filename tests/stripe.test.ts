import { tenantCredentials } from './tenantCredentials';
import { vi, describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import crypto from 'crypto';
import app from '../src/app';
import { prisma } from '../src/db';
import { stripe } from '../src/services/stripeService';
import { ENV } from '../src/config/env';

function generateStripeSignature(payload: string, secret: string = ENV.STRIPE_WEBHOOK_SECRET): string {
  const timestamp = Math.floor(Date.now() / 1000);
  const signedPayload = `${timestamp}.${payload}`;
  const hmac = crypto.createHmac('sha256', secret).update(signedPayload).digest('hex');
  return `t=${timestamp},v1=${hmac}`;
}

describe('PROBE 3 & 4: Stripe Integration, Signature Verification & Event Deduplication', () => {
  const stripeTenantId = 'tenant_stripe_test';

  beforeAll(async () => {
    vi.stubEnv('STRIPE_DEMO_MODE', 'true');
    vi.spyOn(stripe.subscriptions, 'retrieve').mockImplementation(async () => ({
      status: 'active',
      customer: 'cus_test_customer_123',
      metadata: { tenantId: stripeTenantId },
      items: { data: [{ price: { id: ENV.STRIPE_PRO_PRICE_ID } }] },
      current_period_start: 1700000000,
      current_period_end: 1702678400,
    }) as any);
    await prisma.$connect();

    await prisma.plan.upsert({
      where: { id: 'Free' },
      create: { id: 'Free', name: 'Free', apiCallsLimit: 1000, tokensLimit: 100000, priceCents: 0 },
      update: {},
    });

    await prisma.plan.upsert({
      where: { id: 'Pro' },
      create: { id: 'Pro', name: 'Pro', apiCallsLimit: 50000, tokensLimit: 10000000, priceCents: 2900 },
      update: {},
    });

    await prisma.tenant.upsert({
      where: { id: stripeTenantId },
      create: { id: stripeTenantId, name: 'Stripe Test Corp', email: 'stripe_test@acme.com', planId: 'Free', status: 'active' },
      update: { planId: 'Free', status: 'active' },
    });
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    await prisma.processedWebhookEvent.deleteMany({});
    await prisma.tenant.delete({ where: { id: stripeTenantId } }).catch(() => {});
    await prisma.$disconnect();
  });

  it('PROBE 4A: Forged webhook (invalid signature) returns HTTP 400 Bad Request and changes nothing', async () => {
    const payload = JSON.stringify({
      id: 'evt_forged_123',
      type: 'checkout.session.completed',
      data: {
        object: {
          client_reference_id: stripeTenantId,
        },
      },
    });

    const res = await request(app)
      .post('/webhooks/stripe')
      .set('stripe-signature', 't=1234567,v1=invalid_fake_signature_hash')
      .set('Content-Type', 'application/json')
      .send(payload);

    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
    expect(res.body.message).toContain('signature verification failed');

    // Verify tenant plan remains Free
    const tenant = await prisma.tenant.findUnique({ where: { id: stripeTenantId } });
    expect(tenant?.planId).toBe('Free');
  });

  it('PROBE 3 & 4B: Valid signed Stripe webhook flips tenant Free -> Pro and GET /usage reflects new limits', async () => {
    const eventId = `evt_test_checkout_${Date.now()}`;
    const payload = JSON.stringify({
      id: eventId,
      object: 'event',
      type: 'checkout.session.completed',
      data: {
        object: {
          id: 'cs_test_session_123',
          client_reference_id: stripeTenantId,
          customer: 'cus_test_customer_123',
          subscription: 'sub_test_subscription_123',
        },
      },
    });

    const validSignature = generateStripeSignature(payload);

    // Send valid webhook event
    const res = await request(app)
      .post('/webhooks/stripe')
      .set('stripe-signature', validSignature)
      .set('Content-Type', 'application/json')
      .send(payload);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);

    // Verify tenant plan flipped to Pro in DB
    const tenant = await prisma.tenant.findUnique({ where: { id: stripeTenantId } });
    expect(tenant?.planId).toBe('Pro');
    expect(tenant?.status).toBe('active');

    // Verify GET /usage shows Pro limits (50,000 API calls)
    const usageRes = await request(app)
      .get('/usage')
      .set('Authorization', tenantCredentials(stripeTenantId))
      .query({ tenantId: stripeTenantId });

    expect(usageRes.status).toBe(200);
    expect(usageRes.body.plan).toBe('Pro');
    expect(usageRes.body.limits.apiCalls).toBe(50000);
    expect(usageRes.body.limits.tokens).toBe(10000000);

    // PROBE 4C: Replay the exact same webhook event twice -> processed once (ignored as duplicate)
    const replayRes = await request(app)
      .post('/webhooks/stripe')
      .set('stripe-signature', validSignature)
      .set('Content-Type', 'application/json')
      .send(payload);

    expect(replayRes.status).toBe(200);
    expect(replayRes.body.message).toContain('already processed');
  });

  it('PROBE 3 Supplement: Stripe Checkout Session creation endpoint returns valid session payload', async () => {
    const res = await request(app)
      .post('/checkout/session')
      .set('Authorization', tenantCredentials(stripeTenantId))
      .send({ tenantId: stripeTenantId });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.demo).toBe(true);
    expect(res.body.checkoutUrl).toBeDefined();
  });
  it('uses current Stripe state for concurrent and out-of-order events', async () => {
    const send = (id: string, type: string) => {
      const payload = JSON.stringify({
        id, type,
        data: { object: { id: 'sub_test_subscription_123', metadata: { tenantId: stripeTenantId } } },
      });
      return request(app).post('/webhooks/stripe')
        .set('stripe-signature', generateStripeSignature(payload))
        .set('Content-Type', 'application/json')
        .send(payload);
    };

    const original = await stripe.subscriptions.retrieve('sub_test_subscription_123');
    vi.mocked(stripe.subscriptions.retrieve).mockResolvedValue({ ...original, status: 'canceled' });
    const responses = await Promise.all([
      send('evt_stripe_cancelled', 'customer.subscription.deleted'),
      send('evt_stripe_cancelled', 'customer.subscription.deleted'),
      send('evt_stripe_older_update', 'customer.subscription.updated'),
    ]);
    expect(responses.map(({ status }) => status)).toEqual([200, 200, 200]);
    expect(await prisma.processedWebhookEvent.count({ where: { id: 'evt_stripe_cancelled' } })).toBe(1);
    const tenant = await prisma.tenant.findUniqueOrThrow({ where: { id: stripeTenantId } });
    expect(tenant.status).toBe('canceled');
    expect(tenant.planId).toBe('Free');
  });

});
