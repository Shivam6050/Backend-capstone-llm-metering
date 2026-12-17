import type { Reading } from '../../../shared/usage';
export type { Reading } from '../../../shared/usage';
export interface Activity extends Omit<Reading, 'source'> {
  source: Reading['source'] | 'Codex runtime';
  requestKey?: string;
  runtime?: boolean;
  identified?: boolean;
  person: string;
  actorId: string;
  team: string;
}
export type Period = 'Hour' | 'Day' | 'Month' | 'Year';
export const quantity = (n: number) => n.toLocaleString('en-US');
export const compact = (n: number) =>
  new Intl.NumberFormat('en-US', {
    notation: 'compact',
    maximumFractionDigits: 1,
  }).format(n);
export function periodBounds(
  period: Period,
  at: Date,
  offset = 0,
): [Date, Date] {
  const y = at.getUTCFullYear(),
    m = at.getUTCMonth(),
    d = at.getUTCDate(),
    h = at.getUTCHours();
  const date = (delta: number) =>
    new Date(
      Date.UTC(
        y + (period === 'Year' ? delta : 0),
        period === 'Year' ? 0 : m + (period === 'Month' ? delta : 0),
        period === 'Month' || period === 'Year'
          ? 1
          : d + (period === 'Day' ? delta : 0),
        period === 'Hour' ? h + delta : 0,
      ),
    );
  return [date(offset), date(offset + 1)];
}
export function bucketIndex(p: Period, t: Date) {
  return p === 'Hour'
    ? Math.floor(t.getUTCMinutes() / 5)
    : p === 'Day'
      ? t.getUTCHours()
      : p === 'Month'
        ? t.getUTCDate() - 1
        : t.getUTCMonth();
}
export function summarize(rows: Activity[]) {
  return rows.reduce(
    (s, r) => ({
      input: s.input + r.input,
      output: s.output + r.output,
      cached: s.cached + r.cached,
      usd: s.usd + (r.usd ?? 0),
      priced: s.priced + Number(r.usd !== null),
    }),
    { input: 0, output: 0, cached: 0, usd: 0, priced: 0 },
  );
}
export function groups(
  rows: Activity[],
  key: 'actorId' | 'task' | 'provider' | 'team' | 'model',
) {
  const found = new Map<string, Activity[]>();
  for (const row of rows) {
    const value = row[key];
    if (!found.has(value)) found.set(value, []);
    found.get(value)!.push(row);
  }
  return [...found]
    .map(([value, events]) => ({
      value,
      name: key === 'actorId' ? events[0].person : value,
      count: events.length,
      ...summarize(events),
    }))
    .sort(
      (a, b) =>
        b.input + b.output - (a.input + a.output) ||
        a.name.localeCompare(b.name),
    );
}

export function demo(now: Date): Activity[] {
  const people = [
    ['Maya Chen', 'Engineering'],
    ['Leo Park', 'Design'],
    ['Riya Shah', 'Research'],
    ['Omar Ali', 'Engineering'],
  ];
  const tasks = [
    'Code review',
    'Prototyping',
    'Research synthesis',
    'Debugging',
    'Documentation',
  ];
  const rows: Activity[] = [];
  for (let day = 0; day < 365; day++) {
    const count = 6 + ((day * 13) % 19);
    for (let i = 0; i < count; i++) {
      const seed = (day + 1) * 127 + (i + 3) * 71,
        p = seed % 4,
        claude = seed % 7 < 4;
      const time = new Date(
        Date.UTC(
          now.getUTCFullYear(),
          now.getUTCMonth(),
          now.getUTCDate() - day,
          Math.floor((i * 24) / count),
          seed % 60,
        ),
      );
      if (time > now) continue;
      const input = 900 + ((seed * 31) % 11200),
        output = 210 + ((seed * 17) % 1700);
      rows.push({
        id: 'demo-' + seed + '-' + day + '-' + i,
        actorId: 'sample-' + p,
        person: people[p][0],
        team: people[p][1],
        time: time.toISOString(),
        provider: claude ? 'Anthropic' : 'OpenAI',
        model: claude ? 'Claude Sonnet' : 'Codex',
        task: tasks[seed % 5],
        source: claude ? 'Claude Code' : 'Codex CLI',
        input,
        output,
        cached: Math.floor((input * (seed % 8)) / 10),
        usd: (input + output) * 0.000004,
        signal:
          seed % 11 === 0
            ? 'repeated'
            : seed % 13 === 0
              ? 'long-context'
              : seed % 17 === 0
                ? 'vague'
                : 'reviewed',
      });
    }
  }
  return rows;
}

export function reconcileUsage(rows: Activity[]) {
  const imports = rows.filter(row => !row.runtime);
  const runtime = rows.filter(row => row.runtime);
  const provider = (name: string) => {
    const value = name.toLowerCase();
    if (['claude', 'claude code', 'anthropic'].includes(value)) return 'anthropic';
    if (['chatgpt', 'codex', 'openai'].includes(value)) return 'openai';
    return value;
  };
  const dayKey = (r: Activity) => JSON.stringify([r.actorId, provider(r.provider), r.time.slice(0, 10)]);
  const request = (r: Activity) => JSON.stringify([r.actorId, provider(r.provider), r.requestKey ?? r.id]);
  const days = new Set(runtime.map(dayKey));
  const unidentifiedDays = new Set(runtime.filter(r => !r.identified).map(dayKey));
  const byRequest = new Map(runtime.map(r => [request(r), r]));
  const enriched = new Map<string, Activity>();
  const included: Activity[] = [];
  let unlinked = 0;
  for (const row of imports) {
    const match = byRequest.get(request(row));
    if (match) {
      enriched.set(match.id, { ...match, task: row.task, signal: row.signal, usd: row.usd });
    } else if (days.has(dayKey(row)) && (!row.identified || unidentifiedDays.has(dayKey(row)))) {
      // Historical runtimes and transcript exports can assign different IDs to the same request.
      unlinked++;
    } else included.push(row);
  }
  return { combined: [...included, ...runtime.map(r => enriched.get(r.id) ?? r)], imports, runtime, unlinked };
}
