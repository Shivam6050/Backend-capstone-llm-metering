import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../db';
import { decryptString } from '../utils/crypto';

export const nativeProvider = z.enum(['chatgpt', 'claude']);
export type NativeProvider = z.infer<typeof nativeProvider>;
export const yesterday = () =>
  new Date(Date.now() - 86400000).toISOString().slice(0, 10);
export const reportDay = z.iso
  .date()
  .refine((day) => day <= yesterday(), 'Choose a completed UTC day.');
export class ReportError extends Error {
  constructor(
    message: string,
    readonly status = 502,
  ) {
    super(message);
  }
}
const count = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const amount = z.number().finite().nonnegative();
const totals = z.object({
  uncached_text_input_tokens: count.nullish(),
  cached_text_input_tokens: count.nullish(),
  text_output_tokens: count.nullish(),
  cost_usd: amount.nullish(),
  credits: amount.nullish(),
});
const chatRow = z.object({
  user_id: z.string().nullable(),
  totals,
  actor: z.object({ email: z.string().nullish() }).nullish(),
  start_time: count,
  end_time: count,
});
const group = z.object({
  actor: z
    .object({
      type: z.literal('user_actor'),
      user_id: z.string(),
      email_address: z.string().nullish(),
    })
    .nullable(),
});
const usage = z.object({
  group,
  usage: z.object({
    uncached_input_tokens: count,
    cache_read_input_tokens: count,
    cache_creation: z.object({
      ephemeral_1h_input_tokens: count,
      ephemeral_5m_input_tokens: count,
    }),
    output_tokens: count,
  }),
});
const cost = z.object({
  group,
  cost: z.object({
    currency: z.literal('USD'),
    amount: z.string().regex(/^\d+(\.\d{1,6})?$/),
  }),
});
const page = z.object({
  data: z.array(z.unknown()),
  has_more: z.boolean(),
  next_page: z.string().nullable(),
});
interface Row {
  person: string;
  input: number | null;
  cached: number | null;
  output: number | null;
  usd: string | null;
  credits: string | null;
}
const empty = (person: string): Row => ({
  person,
  input: null,
  cached: null,
  output: null,
  usd: null,
  credits: null,
});

async function pages<T>(
  url: URL,
  headers: Record<string, string>,
  schema: z.ZodType<T>,
  signal: AbortSignal,
) {
  const result: T[] = [],
    seen = new Set<string>();
  while (true) {
    const response = await fetch(url, { headers, signal, redirect: 'error' });
    if (!response.ok)
      throw new ReportError(
        response.status === 401 || response.status === 403
          ? 'Provider denied access. Check the reporting key, workspace and plan permissions.'
          : 'Provider report unavailable (HTTP ' + response.status + ').',
      );
    const parsed = page.parse(await response.json());
    result.push(...z.array(schema).parse(parsed.data));
    if (!parsed.has_more) return result;
    const cursor = parsed.next_page;
    if (!cursor || seen.has(cursor) || seen.size >= 99)
      throw new ReportError(
        'Incomplete provider report. No partial totals were published.',
      );
    seen.add(cursor);
    url.searchParams.set('page', cursor);
  }
}

export async function fetchNativeReport(
  provider: NativeProvider,
  externalId: string,
  key: string,
  day: string,
) {
  reportDay.parse(day);
  const start = Date.parse(day + 'T00:00:00Z'),
    end = start + 86400000;
  const signal = AbortSignal.timeout(18000);
  let summary: Row | null, people: Row[];
  try {
    if (provider === 'chatgpt') {
      if (!/^[a-zA-Z0-9_-]{1,100}$/.test(externalId))
        throw new ReportError('Invalid ChatGPT workspace ID.', 400);
      const rows = async (workspace: boolean) => {
        const url = new URL(
          'https://api.chatgpt.com/v1/analytics/workspaces/' +
            externalId +
            '/usage',
        );
        url.search = new URLSearchParams({
          start_time: String(start / 1000),
          end_time: String(end / 1000),
          limit: '1000',
          ...(workspace && { group: 'workspace' }),
        }).toString();
        return pages(url, { Authorization: 'Bearer ' + key }, chatRow, signal);
      };
      const [all, actors] = await Promise.all([rows(true), rows(false)]);
      function convert(r: z.infer<typeof chatRow>): Row {
        if (r.start_time !== start / 1000 || r.end_time !== end / 1000)
          throw new ReportError('Unexpected provider reporting interval.');
        const t = r.totals;
        return {
          person: r.actor?.email || r.user_id || 'Workspace',
          input:
            t.uncached_text_input_tokens == null ||
            t.cached_text_input_tokens == null
              ? null
              : t.uncached_text_input_tokens + t.cached_text_input_tokens,
          cached: t.cached_text_input_tokens ?? null,
          output: t.text_output_tokens ?? null,
          usd: t.cost_usd?.toString() ?? null,
          credits: t.credits?.toString() ?? null,
        };
      }
      if (all.length > 1) throw new ReportError('Unexpected workspace total.');
      summary = all.length ? convert(all[0]) : null;
      people = actors.map(convert);
    } else {
      if (
        start < Math.max(Date.parse('2026-01-01'), Date.now() - 365 * 86400000)
      )
        throw new ReportError(
          'Choose a day within Claude’s reporting retention.',
          400,
        );
      const headers = {
        'x-api-key': key,
        'anthropic-version': '2026-10-21',
        'anthropic-beta': 'analytics-usage-cost-2026-08-24',
        'User-Agent': 'LLM-Meter/1.0',
      };
      const url = (metric: string, byUser: boolean) => {
        const endpoint = new URL(
          'https://api.anthropic.com/v1/organizations/analytics/' + metric,
        );
        endpoint.search = new URLSearchParams({
          starting_at: new Date(start).toISOString(),
          ending_at: new Date(end).toISOString(),
          ...(byUser && {
            'group_by[]': 'actor',
            'actor_types[]': 'user_actor',
          }),
        }).toString();
        return endpoint;
      };
      async function combined(byUser: boolean) {
        const [u, c] = await Promise.all([
          pages(url('usage', byUser), headers, usage, signal),
          pages(url('cost', byUser), headers, cost, signal),
        ]);
        const records = new Map<string, Row>();
        function row(actor: z.infer<typeof group>['actor']) {
          const id = actor?.user_id ?? 'workspace';
          if (!records.has(id))
            records.set(
              id,
              empty(actor?.email_address || actor?.user_id || 'Workspace'),
            );
          return records.get(id)!;
        }
        for (const r of u) {
          const v = r.usage,
            out = row(r.group.actor);
          if (out.input !== null)
            throw new ReportError('Duplicate usage bucket.');
          out.cached = v.cache_read_input_tokens;
          out.input =
            v.uncached_input_tokens +
            out.cached +
            v.cache_creation.ephemeral_1h_input_tokens +
            v.cache_creation.ephemeral_5m_input_tokens;
          out.output = v.output_tokens;
        }
        for (const r of c) {
          const out = row(r.group.actor);
          if (out.usd !== null) throw new ReportError('Duplicate cost bucket.');
          out.usd = new Prisma.Decimal(r.cost.amount).div(100).toFixed();
        }
        return [...records.values()];
      }
      const [all, actors] = await Promise.all([
        combined(false),
        combined(true),
      ]);
      summary = all[0] ?? null;
      people = actors;
    }
    return {
      provider,
      day,
      checkedAt: new Date().toISOString(),
      summary,
      people,
    };
  } catch (err) {
    if (err instanceof ReportError) throw err;
    throw new ReportError(
      'The complete provider report could not be verified. Try again later.',
    );
  }
}

export async function workspaceReport(
  spaceId: string,
  provider: NativeProvider,
  day: string,
) {
  const source = await prisma.nativeSource.findUnique({
    where: { spaceId_provider: { spaceId, provider } },
  });
  if (!source)
    throw new ReportError('Connect this provider in Data sources first.', 404);
  const key = decryptString(source.encryptedKey);
  if (!key)
    throw new ReportError(
      'Stored credential unavailable. Reconnect this provider.',
      503,
    );
  return fetchNativeReport(provider, source.externalId, key, day);
}
