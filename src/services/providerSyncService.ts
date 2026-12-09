import { prisma } from '../db';
import { decryptString } from '../utils/crypto';
import { logger } from '../utils/logger';
import { cacheService } from './cacheService';

export interface ProviderSyncResult {
  subscriptionId: string;
  providerId: string;
  providerName: string;
  success: boolean;
  syncStatus: 'SYNCED' | 'FAILED' | 'NO_KEY';
  message: string;
  balanceUsd?: string;
  tokensRemaining?: number;
  lastSyncedAt: string;
}

export async function syncSubscriptionUsage(subscriptionId: string, userId: string): Promise<ProviderSyncResult> {

  const sub = await prisma.userSubscription.findFirst({
    where: { id: subscriptionId, userId },
  });

  if (!sub) {
    return {
      subscriptionId,
      providerId: 'unknown',
      providerName: 'Unknown',
      success: false,
      syncStatus: 'FAILED',
      message: 'Subscription record not found',
      lastSyncedAt: new Date().toISOString(),
    };
  }

  if (!sub.encryptedApiKey) {
    await prisma.userSubscription.update({
      where: { id: sub.id },
      data: { syncStatus: 'NO_KEY' },
    });
    return {
      subscriptionId: sub.id,
      providerId: sub.providerId,
      providerName: sub.providerName,
      success: false,
      syncStatus: 'NO_KEY',
      message: 'No API key configured for live sync. Add your provider API key to enable real-time telemetry.',
      lastSyncedAt: new Date().toISOString(),
    };
  }

  const rawApiKey = decryptString(sub.encryptedApiKey);
  if (!rawApiKey) {
    await prisma.userSubscription.update({
      where: { id: sub.id },
      data: { syncStatus: 'FAILED' },
    });
    return {
      subscriptionId: sub.id,
      providerId: sub.providerId,
      providerName: sub.providerName,
      success: false,
      syncStatus: 'FAILED',
      message: 'Failed to decrypt provider API key',
      lastSyncedAt: new Date().toISOString(),
    };
  }

  const providerId = sub.providerId.toLowerCase();
  const now = new Date();

  try {
    let balanceCents: number | undefined;
    let tokensRemaining: number | undefined;
    let syncMessage = 'Live sync completed successfully';

    if (providerId === 'deepseek') {
      const resp = await fetch('https://api.deepseek.com/user/balance', {
        signal: AbortSignal.timeout(5000),
        headers: {
          Authorization: 'Bearer ' + rawApiKey,
          Accept: 'application/json',
        },
      });

      if (!resp.ok) {
        throw new Error('DeepSeek API returned HTTP ' + resp.status);
      }

      const data: any = await resp.json();
      if (data.is_available && Array.isArray(data.balance_infos) && data.balance_infos.length > 0) {
        const primary = data.balance_infos[0];
        const totalBal = Number(primary.total_balance);
        if (!Number.isFinite(totalBal)) throw new Error('DeepSeek did not return a usable balance');
        balanceCents = primary.currency === 'USD' ? Math.round(totalBal * 100) : undefined;
        syncMessage = 'Provider-reported balance: ' + totalBal.toFixed(2) + ' ' + primary.currency;
      }
    } else if (providerId === 'openrouter') {
      const resp = await fetch('https://openrouter.ai/api/v1/auth/key', {
        signal: AbortSignal.timeout(5000),
        headers: {
          Authorization: 'Bearer ' + rawApiKey,
          Accept: 'application/json',
        },
      });

      if (!resp.ok) {
        throw new Error('OpenRouter API returned HTTP ' + resp.status);
      }

      const json: any = await resp.json();
      if (json.data) {
        const usage = Number(json.data.usage || 0);
        const remaining = json.data.limit_remaining;
        balanceCents = typeof remaining === 'number' && Number.isFinite(remaining) ? Math.round(remaining * 100) : undefined;
        syncMessage = 'Provider-reported key usage: $' + usage.toFixed(2);
      }
    } else if (providerId === 'groq') {
      const resp = await fetch('https://api.groq.com/openai/v1/models', {
        signal: AbortSignal.timeout(5000),
        headers: {
          Authorization: 'Bearer ' + rawApiKey,
          Accept: 'application/json',
        },
      });

      if (!resp.ok) {
        throw new Error('Groq API returned HTTP ' + resp.status);
      }

      const remainingTokensHdr = resp.headers.get('x-ratelimit-remaining-tokens');
      if (remainingTokensHdr) {
        tokensRemaining = parseInt(remainingTokensHdr, 10);
        syncMessage = 'Live capacity: ' + tokensRemaining.toLocaleString() + ' tokens remaining';
      } else {
        syncMessage = 'Groq API connection verified. The model list does not include token usage.';
      }
    } else if (providerId === 'openai') {
      const resp = await fetch('https://api.openai.com/v1/models', {
        signal: AbortSignal.timeout(5000),
        headers: {
          Authorization: 'Bearer ' + rawApiKey,
          Accept: 'application/json',
        },
      });

      if (!resp.ok) {
        throw new Error('OpenAI API returned HTTP ' + resp.status);
      }

      syncMessage = 'OpenAI API connection verified. Import a response to track provider-reported usage.';
    } else if (providerId === 'gemini' || providerId === 'google') {
      const resp = await fetch('https://generativelanguage.googleapis.com/v1beta/models', { headers: { 'x-goog-api-key': rawApiKey }, signal: AbortSignal.timeout(5000) });
      if (!resp.ok) {
        throw new Error('Google Gemini API returned HTTP ' + resp.status + '. Please verify your API key.');
      }
      const data: any = await resp.json();
      const modelCount = Array.isArray(data.models) ? data.models.length : 0;

      syncMessage = `Google Gemini API verified (${modelCount} models available). Token usage is unavailable from the model list.`;
    } else {
      throw new Error('Provider verification is unavailable for this integration');
    }

    const updateData: any = {
      syncStatus: 'SYNCED',
      lastSyncedAt: now,
    };
    if (balanceCents !== undefined) {
      updateData.balanceCents = balanceCents;
    }


    await prisma.userSubscription.update({
      where: { id: sub.id },
      data: updateData,
    });

    cacheService.delPattern('user_subs_' + sub.userId);

    return {
      subscriptionId: sub.id,
      providerId: sub.providerId,
      providerName: sub.providerName,
      success: true,
      syncStatus: 'SYNCED',
      message: syncMessage,
      balanceUsd: balanceCents !== undefined ? '$' + (balanceCents / 100).toFixed(2) : undefined,
      tokensRemaining,
      lastSyncedAt: now.toISOString(),
    };
  } catch (err: any) {
    logger.error('Live provider sync failed for ' + sub.providerName, {
      error: err.message,
      subscriptionId: sub.id,
    });

    await prisma.userSubscription.update({
      where: { id: sub.id },
      data: {
        syncStatus: 'FAILED',
        lastSyncedAt: now,
      },
    });

    cacheService.delPattern('user_subs_' + sub.userId);

    return {
      subscriptionId: sub.id,
      providerId: sub.providerId,
      providerName: sub.providerName,
      success: false,
      syncStatus: 'FAILED',
      message: 'Upstream sync error: ' + err.message,
      lastSyncedAt: now.toISOString(),
    };
  }
}

export async function syncAllUserSubscriptions(userId: string): Promise<{
  total: number;
  synced: number;
  failed: number;
  results: ProviderSyncResult[];
}> {
  const subscriptions = await prisma.userSubscription.findMany({
    where: { userId },
  });

  const results: ProviderSyncResult[] = [];
  let synced = 0;
  let failed = 0;

  for (const sub of subscriptions) {
    const res = await syncSubscriptionUsage(sub.id, userId);
    results.push(res);
    if (res.success) synced++;
    else failed++;
  }

  return {
    total: subscriptions.length,
    synced,
    failed,
    results,
  };
}
