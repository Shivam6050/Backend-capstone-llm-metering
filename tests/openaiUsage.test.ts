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
      skipDuplicates: true,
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
});
