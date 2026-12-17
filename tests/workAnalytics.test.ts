import { describe, expect, it } from 'vitest';
import { parseUsage } from '../shared/usage';
import { periodBounds, bucketIndex } from '../client/src/analytics/data';
const time = '2024-02-29T23:58:00Z';
const lines = (records: object[]) =>
  records.map((r) => JSON.stringify(r)).join('\n');
describe('session accounting', () => {
  it('folds Claude streaming records and accounts for cache creation and reads once', () => {
    const assistant = {
      type: 'assistant',
      timestamp: time,
      message: {
        id: 'msg_1',
        model: 'sonnet',
        usage: {
          input_tokens: 5,
          cache_read_input_tokens: 30,
          cache_creation_input_tokens: 10,
          output_tokens: 20,
        },
      },
    };
    const prompt = 'please review the SECRET draft';
    const history = lines([
      { type: 'user', message: { content: prompt } },
      assistant,
      assistant,
      { type: 'user', message: { content: prompt } },
      { ...assistant, message: { ...assistant.message, id: 'msg_2' } },
    ]);
    const records = parseUsage(history, '', true);
    expect(records).toHaveLength(2);
    expect(records[1]).toMatchObject({
      input: 45,
      cached: 30,
      output: 20,
      signal: 'repeated',
      task: 'Code review',
    });
    expect(JSON.stringify(records)).not.toContain('SECRET');
    expect(parseUsage(history, '')[0]).toMatchObject({
      signal: 'unreviewed',
      task: 'Unassigned',
    });
  });
  it('ignores duplicate Codex cumulative snapshots and keeps the per-turn counts', () => {
    const event = (sum: number) => ({
      type: 'event_msg',
      timestamp: time,
      payload: {
        type: 'token_count',
        info: {
          total_token_usage: { total_tokens: sum },
          last_token_usage: {
            input_tokens: 20,
            cached_input_tokens: 12,
            output_tokens: 5,
          },
        },
      },
    });
    const history = lines([
      { type: 'session_meta', payload: { id: 'thread' } },
      { type: 'turn_context', payload: { model: 'gpt' } },
      event(25),
      event(25),
      event(50),
    ]);
    const rows = parseUsage(history, 'Docs');
    expect(rows.map((r) => r.input + r.output)).toEqual([25, 25]);
    expect(rows[1]).toMatchObject({ id: 'thread:50', cached: 12, usd: null });
  });
  it('rejects malformed usage data and distinguishes zero cost from missing cost', () => {
    const row = {
      id: 'a',
      provider: 'p',
      model: 'm',
      input: 2,
      output: 1,
      time,
    };
    expect(parseUsage(JSON.stringify([row]), '')[0].usd).toBeNull();
    expect(parseUsage(JSON.stringify([{ ...row, usd: 0 }]), '')[0].usd).toBe(0);
    expect(() =>
      parseUsage(JSON.stringify([{ ...row, cached: 3 }]), ''),
    ).toThrow();
    expect(() =>
      parseUsage(JSON.stringify([{ ...row, time: '2024-02-01' }]), ''),
    ).toThrow();
  });
  it('uses UTC calendar boundaries across a leap day and the new year', () => {
    const at = new Date(time);
    expect(
      periodBounds('Month', at).map((d) => d.toISOString().slice(0, 10)),
    ).toEqual(['2024-02-01', '2024-03-01']);
    expect(periodBounds('Hour', at)[1].toISOString()).toBe(
      '2024-03-01T00:00:00.000Z',
    );
    expect(periodBounds('Year', at, -1)[0].getUTCFullYear()).toBe(2023);
    expect(bucketIndex('Hour', at)).toBe(11);
  });
});

it('separates provider request IDs and reports conflicting copies', () => {
  const row = { id: 'shared', provider: 'OpenAI', time, model: 'demo', input: 100, output: 20 };
  const other = { ...row, provider: 'Anthropic', input: 200 };
  const parsed = parseUsage(JSON.stringify([row, other, row]), '');
  expect(parsed.reduce((n, r) => n + r.input + r.output, 0)).toBe(340);
  expect(() => parseUsage(JSON.stringify([row, { ...row, output: 21 }]), '')).toThrow(/Conflicting usage/);
});

it('reconciles runtime totals by actor and provider and retains overlapping unlinked imports for review', async () => {
  const { reconcileUsage, summarize } = await import('../client/src/analytics/data');
  const base = { id: '1', requestKey: 'same', identified: true, provider: 'OpenAI', actorId: 'amy',
    person: 'Amy', team: 'Research', time, model: 'example', input: 100, output: 20, cached: 4,
    usd: null, signal: 'unreviewed' as const, source: 'Usage export' as const, task: 'Testing' };
  const result = reconcileUsage([base, { ...base, runtime: true, id: 'native', task: 'Unassigned' },
    { ...base, id: 'old', requestKey: 'unknown', identified: false },
    { ...base, id: 'new', requestKey: 'distinct' }, { ...base, actorId: 'bob' }]);
  expect(result.unlinked).toBe(1);
  expect(result.imports).toHaveLength(4);
  expect(result.combined).toHaveLength(3);
  expect(summarize(result.combined)).toMatchObject({ input: 300, output: 60 });
  expect(result.combined.find(r => r.runtime)?.task).toBe('Testing');
});
