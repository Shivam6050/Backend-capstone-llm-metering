import { Prisma } from '@prisma/client';
import { billingTransaction } from '../mongo';

const day = 86_400_000;
export const cycleLength = 30 * day;

export function nextRenewal(end: Date, now: Date) {
  const periods = Math.max(0, Math.floor((+now - +end) / cycleLength) + 1);
  return new Date(+end + periods * cycleLength);
}

export function elapsedDays(end: Date, now = new Date()) {
  return Math.max(1, (+now - (+end - cycleLength)) / day);
}

// Preserve the existing 30-day plan cadence, including its original UTC renewal time.
export async function rollDueCycles(tx: Prisma.TransactionClient, userId: string, id?: string) {
  const now = new Date();
  const due = await tx.userSubscription.findMany({
    where: { userId, id, renewalDate: { lte: now } },
    select: { id: true, renewalDate: true, tokensUsed: true, apiCallsUsed: true },
  });
  for (const sub of due) {
    await tx.userSubscription.update({
      where: { id: sub.id },
      data: {
        priorCycleCounters: { push: { renewalDate: sub.renewalDate, tokensUsed: sub.tokensUsed, apiCallsUsed: sub.apiCallsUsed } },
        tokensUsed: 0, apiCallsUsed: 0, renewalDate: nextRenewal(sub.renewalDate, now),
      },
    });
  }
}

export function refreshCycles(userId: string) {
  return billingTransaction(tx => rollDueCycles(tx, userId));
}

export function meterSubscription(userId: string, id: string, tokens: number) {
  return billingTransaction(async tx => {
    await rollDueCycles(tx, userId, id);
    return tx.userSubscription.update({
      where: { id, userId },
      data: { tokensUsed: { increment: tokens }, apiCallsUsed: { increment: 1 } },
      select: { id: true, providerId: true, providerName: true, tokensUsed: true,
        apiCallsUsed: true, monthlyTokenAllowance: true, renewalDate: true },
    });
  });
}
