import { readFileSync, readdirSync } from 'node:fs';
import { zipSync } from 'fflate';

export function connectorArchive() {
  const root = new URL('./connector/', import.meta.url);
  const files = Object.fromEntries(
    readdirSync(root)
      .sort()
      .map((name) => [name, new Uint8Array(readFileSync(new URL(name, root)))]),
  );
  return zipSync(files, { mtime: new Date(2020, 0, 1), level: 6 });
}
