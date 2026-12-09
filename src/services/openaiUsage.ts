import { z } from 'zod';
import { decryptString } from '../utils/crypto';

const tokenCount = z.number().int().min(0).max(10_000_000);
const responseSchema = z.object({
  id: z.string(),
  status: z.literal('completed'),
  model: z.string().regex(/^gpt-4o(?:-\d{4}-\d{2}-\d{2})?$/),
  service_tier: z.enum(['default', 'auto']).optional(),
  usage: z.object({
    input_tokens: tokenCount,
    input_tokens_details: z.object({ cached_tokens: tokenCount }),
    output_tokens: tokenCount,
    output_tokens_details: z.object({ reasoning_tokens: tokenCount }),
    total_tokens: tokenCount,
  }),
});

export async function retrieveOpenAiUsage(responseId: string, encryptedKey: string) {
  const key = decryptString(encryptedKey);
  if (!key) throw new Error('Reconnect the OpenAI API key');
  const res = await fetch(`https://api.openai.com/v1/responses/${encodeURIComponent(responseId)}`, {
    headers: { Authorization: `Bearer ${key}` },
    signal: AbortSignal.timeout(5000),
    redirect: 'error',
  });
  if (!res.ok) throw new Error('OpenAI could not retrieve this response');

  const parsed = responseSchema.safeParse(await res.json());
  if (!parsed.success || parsed.data.id !== responseId) {
    throw new Error('A completed standard-tier GPT-4o response with token usage is required');
  }
  const { model, usage } = parsed.data;
  const cachedInputTokens = usage.input_tokens_details.cached_tokens;
  const reasoningTokens = usage.output_tokens_details.reasoning_tokens;
  const inputTokens = usage.input_tokens - cachedInputTokens;
  const outputTokens = usage.output_tokens - reasoningTokens;
  if (inputTokens < 0 || outputTokens < 0 || usage.total_tokens !== usage.input_tokens + usage.output_tokens) {
    throw new Error('OpenAI returned inconsistent token totals');
  }
  return { model, inputTokens, cachedInputTokens, outputTokens, reasoningTokens };
}
