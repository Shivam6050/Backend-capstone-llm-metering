import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import app from '../src/app';
import { prisma } from '../src/db';
import { encryptString } from '../src/utils/crypto';
import { tenantCredentials } from './tenantCredentials';

describe('OpenAI provider-reported usage import', () => {
  const userId = 'openai-import-test';
  const otherId = 'openai-import-other';
  const responseId = 'resp_example';

  beforeAll(async () => {
    await prisma.user.createMany({
      data: [userId, otherId].map((id) => ({ id, email: `${id}@test.example`, name: id, passwordHash: 'unused' })),
    });
    await prisma.userSubscription.create({
      data: {
        userId, providerId: 'openai', providerName: 'OpenAI', planName: 'API',
        renewalDate: new Date(), encryptedApiKey: encryptString('test-placeholder-key'),
      },
    });
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    await prisma.tenant.deleteMany({ where: { id: { in: [userId, otherId] } } });
    await prisma.user.deleteMany({ where: { id: { in: [userId, otherId] } } });
    await prisma.$disconnect();
  });

  it('normalizes provider counts, records a single event and scopes the CSV to its owner', async () => {
    const fetchResponse = vi.fn(async () => Response.json({
      id: responseId, status: 'completed', model: 'gpt-4o-2024-08-06', service_tier: 'default',
      usage: {
        input_tokens: 2000, input_tokens_details: { cached_tokens: 1000 },
        output_tokens: 1000, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: 3000,
      },
    }));
    vi.stubGlobal('fetch', fetchResponse);

    const send = (id: string) => request(app).post('/api/v1/usage-events/openai')
      .set('Authorization', tenantCredentials(id)).send({ responseId });

    const first = await send(userId);
    expect(first.status).toBe(200);
    expect(first.body.data.metrics.totalTokens).toBe(3000);
    expect(first.body.data.cost.microCents).toBe(13750);
    expect(first.body.data.source).toBe('reported');
    const retry = await send(userId);
    expect(retry.body).toEqual(first.body);
    expect((await send(otherId)).status).toBe(422);
    expect(fetchResponse).toHaveBeenCalledTimes(1);
    expect(fetchResponse).toHaveBeenCalledWith(
      'https://api.openai.com/v1/responses/resp_example',
      expect.objectContaining({ headers: { Authorization: 'Bearer test-placeholder-key' } }),
    );

    const exportAs = (id: string) => request(app).get('/api/v1/user/export/usage-events.csv')
      .set('Authorization', tenantCredentials(id));
    expect((await exportAs(userId)).text).toContain('openai,gpt-4o-2024-08-06,reported,3000,0.013750');
    expect((await exportAs(otherId)).text).not.toContain('gpt-4o');
  });
  it('exports every event across page boundaries with equal timestamps', async () => {
    const stamp = new Date(Date.now() - 10000);
    await prisma.usageEvent.createMany({ data: Array.from({ length: 505 }, (_, i) => ({
      tenantId: userId, provider: 'openai', type: 'fixture', model: 'export-' + i,
      totalTokens: 1, apiCallsCount: 1, costMicroCents: 0, createdAt: stamp,
    })) });
    const csv = await request(app).get('/api/v1/user/export/usage-events.csv').set('Authorization', tenantCredentials(userId));
    expect(csv.status).toBe(200);
    const matches = csv.text.match(/,export-\d+,/g) || [];
    expect(matches).toHaveLength(505);
    expect(new Set(matches).size).toBe(505);
  });

  it('rolls an expired counter once under concurrent writes and reports a current total', async () => {
    const sub = await prisma.userSubscription.findFirstOrThrow({ where: { userId } });
    const expired = new Date(Date.now() - 2 * 86400000);
    await prisma.userSubscription.update({ where: { id: sub.id }, data: {
      tokensUsed: 999, apiCallsUsed: 9, renewalDate: expired,
    } });
    const submit = (tokens: number) => request(app).post('/api/v1/user/subscriptions/' + sub.id + '/meter')
      .set('Authorization', tenantCredentials(userId)).send({ tokensToMeter: tokens });
    const replies = await Promise.all([submit(100), submit(200)]);
    expect(replies.map(r => r.status)).toEqual([200, 200]);
    const response = await request(app).get('/api/v1/user/subscriptions').set('Authorization', tenantCredentials(userId));
    expect(response.body.data.subscriptions[0]).toMatchObject({
      tokensUsed: 300, renewalDate: new Date(+expired + 30 * 86400000).toISOString(),
      prediction: { dailyVelocityTokens: 150 },
    });
    const saved = await prisma.userSubscription.findUniqueOrThrow({ where: { id: sub.id } });
    expect(saved.apiCallsUsed).toBe(2);
    expect(saved.priorCycleCounters.filter(c => +c.renewalDate === +expired)).toMatchObject([{ tokensUsed: 999, apiCallsUsed: 9 }]);
  });

});
