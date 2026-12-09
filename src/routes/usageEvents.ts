import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db';
import { AuthenticatedRequest } from '../middleware/security';
import { requireTenant } from '../middleware/tenantAuth';
import { validateRequest } from '../middleware/validate';
import { cacheService } from '../services/cacheService';
import { recordUsageEvent } from '../services/meterService';
import { retrieveOpenAiUsage } from '../services/openaiUsage';

export const usageEventsRouter = Router();
usageEventsRouter.use('/api/v1/usage-events', requireTenant);

const importSchema = z.object({
  body: z.object({ responseId: z.string().regex(/^resp_[a-zA-Z0-9_-]{1,150}$/) }),
});

usageEventsRouter.post('/api/v1/usage-events/openai', validateRequest(importSchema), async (req: AuthenticatedRequest, res, next) => {
  try {
    const userId = req.tenantId!;
    const { responseId } = req.body;
    const idempotencyKey = `openai-response:${responseId}`;
    const existing = await prisma.idempotencyRecord.findUnique({
      where: { tenantId_key: { tenantId: userId, key: idempotencyKey } },
    });
    if (existing) return res.status(existing.statusCode).json(JSON.parse(existing.responseBody));

    const subscription = await prisma.userSubscription.findFirst({
      where: { userId, providerId: 'openai', encryptedApiKey: { not: null } },
      orderBy: { createdAt: 'asc' },
    });
    if (!subscription?.encryptedApiKey) {
      return res.status(422).json({ success: false, message: 'Add an OpenAI subscription with an API key first.' });
    }
    let usage;
    try {
      usage = await retrieveOpenAiUsage(responseId, subscription.encryptedApiKey);
    } catch {
      return res.status(422).json({
        success: false, message: 'Could not import a completed GPT-4o response. Check the ID, API key, and response usage.',
      });
    }
    const result = await recordUsageEvent({
      tenantId: userId, provider: 'openai', type: 'ai_tokens', endpoint: 'openai-import',
      idempotencyKey, source: 'reported', providerRequestId: responseId, subscriptionId: subscription.id, ...usage,
    });
    if (result.statusCode === 200) await cacheService.delPattern(`user_subs_${userId}`);
    return res.status(result.statusCode).json(result.responseBody);
  } catch (error) {
    next(error);
  }
});

usageEventsRouter.get('/api/v1/usage-events', async (req: AuthenticatedRequest, res, next) => {
  try {
    const events = await prisma.usageEvent.findMany({
      where: { tenantId: req.tenantId! },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 100,
      select: {
        id: true, provider: true, model: true, source: true, totalTokens: true,
        costMicroCents: true, pricingVersion: true, createdAt: true,
      },
    });
    return res.json({ success: true, events });
  } catch (error) {
    next(error);
  }
});
