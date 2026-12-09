import { requireTenant } from '../middleware/tenantAuth';
import { Router, Response, NextFunction } from 'express';
import { z } from 'zod';
import { AuthenticatedRequest } from '../middleware/security';
import { recordUsageEvent } from '../services/meterService';
import { validateRequest } from '../middleware/validate';
import { prisma } from '../db';
import { cacheService } from '../services/cacheService';

const billableRouter = Router();

const billableSchema = z.object({
  body: z.object({
    tenantId: z.string().optional(),
    provider: z.enum(['openai', 'claude', 'groq', 'deepseek', 'gemini', 'custom']).optional().default('openai'),
    prompt: z.string().optional(),
    inputTokens: z.number().int().min(0).max(10000000).optional().default(0),
    cachedInputTokens: z.number().int().min(0).max(10000000).optional().default(0),
    outputTokens: z.number().int().min(0).max(10000000).optional().default(0),
    reasoningTokens: z.number().int().min(0).max(10000000).optional().default(0),
    apiCallsCount: z.number().int().min(1).max(50000).optional().default(1),
  }),
});

async function handleBillableAction(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const tenantId = req.tenantId || '';
    const idempotencyKey = req.get('Idempotency-Key');
    if (idempotencyKey && (idempotencyKey.length > 150 || idempotencyKey.startsWith('openai-response:'))) {
      return res.status(400).json({ success: false, error: 'INVALID_IDEMPOTENCY_KEY' });
    }

    const {
      provider = 'openai',
      prompt = 'Simulated LLM prompt execution',
      inputTokens,
      cachedInputTokens,
      outputTokens,
      reasoningTokens,
      apiCallsCount,
    } = req.body;

    const totalReqTokens = inputTokens + cachedInputTokens + outputTokens + reasoningTokens;
    const isAiTokensAction = totalReqTokens > 0;
    const type = isAiTokensAction ? 'ai_tokens' : 'api_call';

    const aliases = provider === 'claude' ? ['claude', 'anthropic']
      : provider === 'gemini' ? ['gemini', 'google'] : [provider];
    const subscription = await prisma.userSubscription.findFirst({
      where: { userId: tenantId, providerId: { in: aliases } },
      orderBy: { createdAt: 'asc' },
    });
    const result = await recordUsageEvent({
      tenantId, provider, idempotencyKey, endpoint: 'simulate', type, prompt,
      apiCallsCount, inputTokens, cachedInputTokens, outputTokens, reasoningTokens,
      subscriptionId: subscription?.id,
      payloadToReturn: {
        provider,
        generatedText: `Simulated ${provider} response for: "${prompt.substring(0, 60)}"`,
      },
    });
    if (result.statusCode === 200) {
      await cacheService.delPattern(`user_subs_${tenantId}`);
    }

    return res.status(result.statusCode).json(result.responseBody);
  } catch (error) {
    next(error);
  }
}

// Support both /api/v1/generate and /generate for probe compliance
billableRouter.post('/api/v1/generate', validateRequest(billableSchema), requireTenant, handleBillableAction);
billableRouter.post('/generate', validateRequest(billableSchema), requireTenant, handleBillableAction);

export { billableRouter };
