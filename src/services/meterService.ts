import { rollDueCycles } from './subscriptionCycle';
import { billingTransaction } from '../mongo';
import crypto from 'crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '../db';
import { calculateUsageCost } from './costCalculator';
import { evaluateQuota } from './quotaService';

export interface MeterRecordParams {
  tenantId: string;
  provider?: string;
  idempotencyKey?: string;
  endpoint: string;
  type: 'api_call' | 'ai_tokens';
  apiCallsCount?: number;
  inputTokens?: number;
  cachedInputTokens?: number;
  outputTokens?: number;
  reasoningTokens?: number;
  prompt?: string;
  payloadToReturn?: unknown;
  subscriptionId?: string;
  source?: 'simulated' | 'reported';
  model?: string;
  providerRequestId?: string;
}

export interface MeterRecordResult {
  isDuplicate: boolean;
  statusCode: number;
  responseBody: any;
  usageEventId?: string;
}

export async function recordUsageEvent(params: MeterRecordParams): Promise<MeterRecordResult> {
  const {
    tenantId, provider = 'openai', idempotencyKey, endpoint, type, prompt, payloadToReturn = {},
    subscriptionId, source = 'simulated', model, providerRequestId, apiCallsCount = 1,
    inputTokens = 0, cachedInputTokens = 0, outputTokens = 0, reasoningTokens = 0,
  } = params;
  const counts = { inputTokens, cachedInputTokens, outputTokens, reasoningTokens };
  const requestHash = crypto.createHash('sha256').update(JSON.stringify({
    provider, endpoint, type, prompt, apiCallsCount, ...counts,
    source, model, providerRequestId, subscriptionId,
  })).digest('hex');

  return billingTransaction(async (tx) => {
    // All writes for a tenant wait for the previous transaction to commit.
    await tx.tenant.update({where:{id:tenantId},data:{meterRevision:{increment:1}}});
    if (idempotencyKey) {
      const existing = await tx.idempotencyRecord.findUnique({
        where: { tenantId_key: { tenantId, key: idempotencyKey } },
      });
      if (existing) {
        if (existing.requestHash !== requestHash) {
          return {
            isDuplicate: true,
            statusCode: 409,
            responseBody: { success: false, error: 'IDEMPOTENCY_KEY_CONFLICT' },
          };
        }
        return {
          isDuplicate: true,
          statusCode: existing.statusCode,
          responseBody: JSON.parse(existing.responseBody),
        };
      }
    }

    const quota = await evaluateQuota(tenantId, apiCallsCount, {
      input: inputTokens, cachedInput: cachedInputTokens, output: outputTokens, reasoning: reasoningTokens,
    }, tx);

    const result = quota.allowed
      ? await persistUsage(tx, { ...params, provider, apiCallsCount, ...counts, source, payloadToReturn })
      : {
          isDuplicate: false,
          statusCode: quota.statusCode ?? 429,
          responseBody: {
            success: false, error: quota.errorCode, message: quota.message,
            usage: quota.usageSummary.used, limits: quota.usageSummary.limits,
          },
        };

    if (idempotencyKey) {
      await tx.idempotencyRecord.create({
        data: {
          tenantId, key: idempotencyKey, endpoint, requestHash,
          statusCode: result.statusCode, responseBody: JSON.stringify(result.responseBody),
        },
      });
    }
    return result;
  });
}

async function persistUsage(tx: Prisma.TransactionClient, params: MeterRecordParams): Promise<MeterRecordResult> {
  const {
    tenantId, provider = 'openai', type, idempotencyKey, subscriptionId, model,
    source = 'simulated', providerRequestId, payloadToReturn, apiCallsCount = 1,
    inputTokens = 0, cachedInputTokens = 0, outputTokens = 0, reasoningTokens = 0,
  } = params;
  const totalTokens = inputTokens + cachedInputTokens + outputTokens + reasoningTokens;
  const metrics = { apiCallsCount, inputTokens, cachedInputTokens, outputTokens, reasoningTokens, totalTokens };
  const cost = calculateUsageCost({ provider, model, source, ...metrics });
  const event = await tx.usageEvent.create({
    data: {
      tenantId, provider, type, ...metrics, idempotencyKey, source, providerRequestId,
      model: cost.model, pricingVersion: cost.pricingVersion, costMicroCents: cost.totalMicroCents,
    },
  });
  if (subscriptionId) {
    await rollDueCycles(tx, tenantId, subscriptionId);
    await tx.userSubscription.updateMany({
      where: { id: subscriptionId, userId: tenantId },
      data: { tokensUsed: { increment: totalTokens }, apiCallsUsed: { increment: apiCallsCount } },
    });
  }

  return {
    isDuplicate: false,
    statusCode: 200,
    usageEventId: event.id,
    responseBody: {
      success: true,
      data: {
        usageEventId: event.id, tenantId, provider, type, metrics, source,
        model: event.model, pricingVersion: event.pricingVersion,
        cost: { microCents: cost.totalMicroCents, cents: cost.totalCents, usd: cost.formattedUsd },
        result: payloadToReturn,
      },
    },
  };
}
