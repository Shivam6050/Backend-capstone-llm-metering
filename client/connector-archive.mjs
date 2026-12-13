import { readFileSync, readdirSync } from 'node:fs';
import { zipSync } from 'fflate';

export function connectorArchive(directory = 'connector') {
  const root = new URL('./' + directory + '/', import.meta.url);
  const files = {};
  function collect(folder) {
    for (const entry of readdirSync(new URL(folder, root), { withFileTypes: true })) {
      const name = folder + entry.name;
      if (entry.isDirectory()) collect(name + '/');
      else if (entry.isFile()) files[name] = new Uint8Array(readFileSync(new URL(name, root)));
    }
  }
  collect('');
  return zipSync(files, { mtime: new Date(2020, 0, 1), level: 6 });
}
