import { sameMeterReading } from '../src/services/measurement';
export { sameMeterReading };
export type Signal =
  'unreviewed' | 'reviewed' | 'repeated' | 'long-context' | 'vague';
export type Source = 'Claude Code' | 'Codex CLI' | 'Usage export';
export interface Reading {
  id: string;
  time: string;
  providerRequestId?: string;
  provider: string;
  model: string;
  task: string;
  source: Source;
  input: number;
  output: number;
  cached: number;
  usd: number | null;
  signal: Signal;
}


function count(value: unknown) {
  if (
    typeof value !== 'number' ||
    !Number.isInteger(value) ||
    value < 0 ||
    value > 2e9
  )
    throw Error('Token counts must be non-negative integers under 2 billion.');
  return value;
}
function short(value: unknown, fallback?: string) {
  const v = typeof value === 'string' ? value.trim() : '';
  if (!v && fallback) return fallback;
  if (!v || v.length > 100)
    throw Error(
      'Provider, model and workload labels must be 1–100 characters.',
    );
  return v;
}
function stamp(value: unknown) {
  if (
    typeof value !== 'string' ||
    !/(Z|[+-]\d\d:\d\d)$/i.test(value) ||
    !Number.isFinite(Date.parse(value))
  )
    throw Error('Each event needs a timestamp with a timezone.');
  return new Date(value).toISOString();
}
function classify(prompt: string, seen: Set<string>, review: boolean): Signal {
  if (!review || !prompt.trim()) return 'unreviewed';
  const normalized = prompt.trim().toLowerCase().replace(/\s+/g, ' ');
  const repeated = seen.has(normalized);
  seen.add(normalized);
  if (repeated) return 'repeated';
  if (prompt.length >= 4000) return 'long-context';
  if (
    /^(help|fix (it|this)|try again|do it|make it better)[.!?]*$/i.test(
      normalized,
    )
  )
    return 'vague';
  return 'reviewed';
}

function workload(prompt: string, fallback: string, review: boolean) {
  if (!review || fallback !== 'Unassigned') return fallback;
  const patterns: [RegExp, string][] = [
    [/\b(debug|bug|stack trace|exception|fix)\b/i, 'Debugging'],
    [/\b(review|pull request|code audit)\b/i, 'Code review'],
    [/\b(test|tests|coverage)\b/i, 'Testing'],
    [/\b(documentation|readme|document)\b/i, 'Documentation'],
    [/\b(research|summarize|analyse|analyze)\b/i, 'Research'],
    [/\b(design|prototype|wireframe)\b/i, 'Design'],
  ];
  return patterns.find(([pattern]) => pattern.test(prompt))?.[1] ?? fallback;
}

export function parseUsage(
  text: string,
  defaultTask: string,
  review = false,
): Reading[] {
  const seen = new Set<string>();
  const output = new Map<string, Reading>();
  function save(r: Reading) {
    if (!r.id || r.id.length > 220 || r.cached > r.input)
      throw Error('Invalid event ID or cached token count.');
    const key = JSON.stringify([r.source, r.provider.toLowerCase(), r.id]);
    const prior = output.get(key);
    if (r.source === 'Usage export' && prior && !sameMeterReading(prior, r))
      throw Error('Conflicting usage for event ' + r.id + ' from ' + r.provider + '. Check the export before importing.');
    output.set(key, r);
  }
  const fallback = short(defaultTask, 'Unassigned');
  if (text.trimStart().startsWith('[')) {
    const array: unknown = JSON.parse(text);
    if (!Array.isArray(array))
      throw Error('Expected an array of usage events.');
    for (const row of array) {
      if (!row || typeof row.id !== 'string')
        throw Error('Each event needs a stable string ID.');
      const usd = row.usd ?? null;
      if (
        usd !== null &&
        (typeof usd !== 'number' ||
          !Number.isFinite(usd) ||
          usd < 0 ||
          usd > 1e6)
      )
        throw Error('Reported USD must be a non-negative number.');
      save({
        id: row.id,
        time: stamp(row.time),
        ...(row.providerRequestId && { providerRequestId: short(row.providerRequestId) }),
        provider: short(row.provider),
        model: short(row.model),
        task: short(
          row.task,
          workload(
            typeof row.prompt === 'string' ? row.prompt : '',
            fallback,
            review,
          ),
        ),
        input: count(row.input),
        output: count(row.output),
        cached: count(row.cached ?? 0),
        usd,
        source: 'Usage export',
        signal: classify(
          typeof row.prompt === 'string' ? row.prompt : '',
          seen,
          review,
        ),
      });
    }
  } else {
    let task = fallback,
      session = '',
      model = 'Unknown model',
      signal: Signal = 'unreviewed',
      previousTotal = -1;
    for (const [index, line] of text.split(/\r?\n/).entries()) {
      if (!line.trim()) continue;
      let r;
      try {
        r = JSON.parse(line);
      } catch {
        throw Error('Invalid JSON on line ' + (index + 1) + '.');
      }
      if (!r || typeof r !== 'object') continue;
      if (r.type === 'user' && !r.isMeta) {
        const content = r.message?.content;
        const prompt = Array.isArray(content)
          ? content
              .filter((v) => v?.type === 'text')
              .map((v) => v.text)
              .join(' ')
          : content;
        if (typeof prompt === 'string' && prompt.trim()) {
          signal = classify(prompt, seen, review);
          task = workload(prompt, fallback, review);
        }
      }
      if (r.type === 'assistant' && r.message?.usage && r.message.id) {
        const u = r.message.usage;
        const cached = count(u.cache_read_input_tokens ?? 0);
        save({
          id: String(r.message.id),
          ...(r.requestId && { providerRequestId: short(r.requestId) }),
          time: stamp(r.timestamp),
          provider: 'Anthropic',
          model: short(r.message.model, 'Unknown model'),
          task,
          input: count(
            count(u.input_tokens) +
              cached +
              count(u.cache_creation_input_tokens ?? 0),
          ),
          cached,
          output: count(u.output_tokens),
          source: 'Claude Code',
          usd: null,
          signal,
        });
      }
      if (r.type === 'session_meta') {
        session = String(r.payload?.id ?? '');
        previousTotal = -1;
      }
      if (r.type === 'turn_context')
        model = short(r.payload?.model, 'Unknown model');
      if (r.type === 'event_msg' && r.payload?.type === 'user_message') {
        const prompt = String(r.payload.message ?? '');
        signal = classify(prompt, seen, review);
        task = workload(prompt, fallback, review);
      }
      if (
        r.type === 'event_msg' &&
        r.payload?.type === 'token_count' &&
        session
      ) {
        const info = r.payload.info;
        if (!info?.last_token_usage || !info?.total_token_usage) continue;
        const total = info.total_token_usage.total_tokens;
        if (
          !Number.isSafeInteger(total) ||
          total <= previousTotal ||
          total <= 0
        )
          continue;
        previousTotal = total;
        const u = info.last_token_usage;
        save({
          id: session + ':' + total,
          time: stamp(r.timestamp),
          provider: 'OpenAI',
          model,
          task,
          input: count(u.input_tokens),
          output: count(u.output_tokens),
          cached: count(u.cached_input_tokens ?? 0),
          source: 'Codex CLI',
          usd: null,
          signal,
        });
      }
    }
  }
  if (!output.size)
    throw Error(
      'No supported usage events found. Select a Claude Code or Codex CLI session file, or use the JSON template.',
    );
  return [...output.values()];
}
