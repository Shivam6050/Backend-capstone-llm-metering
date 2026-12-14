import type { HistoryRow } from './parse';

export function exchangePreview(fragment: string): HistoryRow[] | null {
  const params = new URLSearchParams(fragment.replace(/^#/, ''));
  const id = params.get('exchange'),
    provider = params.get('provider'),
    time = params.get('time');
  if (
    !id ||
    !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id) ||
    (provider !== 'ChatGPT' && provider !== 'Claude') ||
    !time ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(time) ||
    !Number.isFinite(Date.parse(time))
  )
    return null;
  const i = params.get('input') ?? '',
    o = params.get('output') ?? '';
  if (![i, o].every((n) => /^\d{1,6}$/.test(n))) return null;
  const base = {
    provider,
    time,
    conversationId: 'exchange:' + id,
    collection: 'exchange' as const,
    title: 'Saved exchange · ' + time.slice(0, 16).replace('T', ' ') + ' UTC',
  };
  return [
    {
      ...base,
      provider,
      role: 'user',
      id: 'prompt',
      input: Number(i),
      output: 0,
    },
    {
      ...base,
      provider,
      role: 'assistant',
      id: 'reply',
      input: 0,
      output: Number(o),
    },
  ];
}
