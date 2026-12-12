// Run with npm run collect -- /path/to/selected/session-or-directory [--watch] [--coach]
import { opendir, readFile, stat } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { parseUsage } from '../shared/usage';

async function* files(path: string): AsyncGenerator<string> {
  const info = await stat(path);
  if (info.isFile()) {
    yield path;
    return;
  }
  for await (const entry of await opendir(path)) {
    const full = join(path, entry.name);
    if (entry.isDirectory()) yield* files(full);
    else if (entry.isFile() && entry.name.endsWith('.jsonl')) yield full;
  }
}
async function main() {
  const args = process.argv.slice(2),
    selected = args.find((a) => !a.startsWith('--'));
  const key = process.env.LLM_METER_KEY;
  if (!selected || !key)
    throw Error(
      'Set LLM_METER_KEY and specify a session file or directory you want to share.',
    );
  const endpoint = new URL(
    '/api/v1/collect',
    process.env.LLM_METER_URL ||
      'https://backend-capstone-llm-metering-pied.vercel.app',
  );
  if (
    endpoint.protocol !== 'https:' &&
    !['localhost', '127.0.0.1'].includes(endpoint.hostname)
  )
    throw Error('Remote collectors require HTTPS.');
  const stamps = new Map<string, number>(),
    sent = new Map<string, Set<string>>();
  const watch = args.includes('--watch');
  do {
    let failed = 0;
    for await (const path of files(resolve(selected))) {
      try {
        const info = await stat(path);
        if (stamps.get(path) === info.mtimeMs) continue;
        if (info.size > 32 * 1024 * 1024)
          throw Error('File is larger than 32 MB.');
        const rows = parseUsage(
          await readFile(path, 'utf8'),
          process.env.LLM_METER_TASK || 'Unassigned',
          args.includes('--coach'),
        );
        const known = sent.get(path) ?? new Set<string>();
        const pending = rows.filter((row) => !known.has(row.id));
        for (let i = 0; i < pending.length; i += 75) {
          const batch = pending.slice(i, i + 75);
          const response = await fetch(endpoint, {
            method: 'POST',
            redirect: 'error',
            headers: {
              Authorization: 'Bearer ' + key,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify(batch),
            signal: AbortSignal.timeout(20000),
          });
          if (!response.ok) throw Error('Collector HTTP ' + response.status);
          const { added } = (await response.json()) as { added: number };
          console.log(added + ' new usage events saved.');
          batch.forEach((row) => known.add(row.id));
          sent.set(path, known);
        }
        stamps.set(path, info.mtimeMs);
      } catch (e) {
        failed++;
        console.error('Session skipped:', (e as Error).message);
      }
    }
    if (!watch) {
      if (failed) process.exitCode = 1;
      break;
    }
    await wait(60000);
  } while (watch);
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
