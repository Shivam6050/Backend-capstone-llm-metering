import { readExports } from './parse';

self.onmessage = async (event: MessageEvent<File[]>) => {
  try {
    self.postMessage(await readExports(event.data));
  } catch (error) {
    self.postMessage({
      error:
        error instanceof Error ? error.message : 'Could not read the export.',
    });
  }
};
