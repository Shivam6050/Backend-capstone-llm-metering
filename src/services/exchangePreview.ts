import { randomUUID } from 'node:crypto';
import { z } from 'zod';

export const exchangeTool = {
  name: 'preview_selected_exchange',
  description:
    'When explicitly asked to save one exchange, show the user the exact prompt and reply and obtain approval to send those texts for counting. Return the review link. Nothing is saved until the user confirms in their browser.',
  annotations: {
    readOnlyHint: true,
    destructiveHint: false,
    openWorldHint: false,
  },
  securitySchemes: [{ type: 'noauth' }],
  inputSchema: {
    type: 'object',
    properties: {
      provider: { type: 'string', enum: ['ChatGPT', 'Claude'] },
      prompt: { type: 'string', minLength: 1, maxLength: 12000 },
      reply: { type: 'string', minLength: 1, maxLength: 12000 },
    },
    required: ['provider', 'prompt', 'reply'],
    additionalProperties: false,
  },
};

export async function previewExchange(args: unknown, origin: string) {
  const result = z
    .object({
      provider: z.enum(['ChatGPT', 'Claude']),
      prompt: z.string().min(1).max(12000),
      reply: z.string().min(1).max(12000),
    })
    .strict()
    .safeParse(args);
  if (!result.success)
    return {
      isError: true,
      content: [
        {
          type: 'text',
          text: 'Select one prompt and reply of up to 12,000 characters each.',
        },
      ],
    };
  const { countTokens } = require('gpt-tokenizer/encoding/o200k_base') as Pick<
    typeof import('gpt-tokenizer/cjs/encoding/o200k_base'),
    'countTokens'
  >;
  const { provider, prompt, reply } = result.data,
    options = { disallowedSpecial: new Set<string>() };
  const input = countTokens(prompt, options),
    output = countTokens(reply, options);
  const url = new URL('/', origin);
  url.searchParams.set('view', 'personal-history');
  url.hash = new URLSearchParams({
    exchange: randomUUID(),
    provider,
    input: String(input),
    output: String(output),
    time: new Date().toISOString(),
  }).toString();
  return {
    content: [
      {
        type: 'text',
        text: `Visible-text estimates for the selected ${provider} exchange: ${input} input and ${output} output tokens. Review and save in your browser: ${url.href}`,
      },
    ],
  };
}
