import { readFileSync } from 'node:fs';
import { createHash, webcrypto } from 'node:crypto';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

const manifest = JSON.parse(
  readFileSync('client/connector/manifest.json', 'utf8'),
);
const id = createHash('sha256')
  .update(Buffer.from(manifest.key, 'base64'))
  .digest('hex')
  .slice(0, 32)
  .replace(/./g, (hex) => String.fromCharCode(97 + parseInt(hex, 16)));
const dashboard = new URL(manifest.externally_connectable.matches[0]).origin;
type Payload = Record<string, any>;
type Listener = (
  msg: Payload,
  sender: Payload,
  reply: (data?: any) => void,
) => unknown;
function harness() {
  const state: Payload = {};
  let internal: Listener, external: Listener;
  const popup = { url: 'chrome-extension://' + id + '/popup.html' };
  const store = {
    setAccessLevel: vi.fn(),
    get: async () => structuredClone(state),
    set: async (update: Payload) =>
      Object.assign(state, structuredClone(update)),
    remove: async (key: string) => {
      delete state[key];
    },
    clear: async () => {
      for (const key of Object.keys(state)) delete state[key];
    },
  };
  const fetch = vi.fn(async (_url: string, _init: RequestInit) => ({
    ok: true,
    json: async () => ({ added: 1 }),
  }));
  const chrome = {
    storage: { local: store },
    tabs: { query: async () => [] },
    alarms: { create() {}, onAlarm: { addListener() {} } },
    runtime: {
      getURL: () => popup.url,
      onInstalled: { addListener() {} },
      onStartup: { addListener() {} },
      onMessage: {
        addListener(handler: Listener) {
          internal = handler;
        },
      },
      onMessageExternal: {
        addListener(handler: Listener) {
          external = handler;
        },
      },
    },
  };
  runInNewContext(readFileSync('client/connector/worker.js', 'utf8'), {
    chrome,
    crypto: webcrypto,
    fetch,
    AbortSignal,
  });
  function send(
    message: Payload,
    sender = popup as Payload,
    outside = false,
  ): Promise<any> {
    return new Promise((resolve) => {
      if ((outside ? external : internal)(message, sender, resolve) !== true)
        resolve(undefined);
    });
  }
  return { state, send, fetch, store };
}
describe('packaged browser worker', () => {
  it('uses the same extension identity for the dashboard, CORS and manifest', () => {
    for (const path of [
      'src/app.ts',
      'client/src/analytics/BrowserConnector.tsx',
    ]) {
      expect(readFileSync(path, 'utf8')).toContain(id);
    }
  });
  it('pairs only from the dashboard, records opted-in sites, isolates text and clears a previous workspace', async () => {
    const { state, send, fetch, store } = harness();
    const paired = {
      type: 'pair',
      workspace: 'Design',
      key: 'lmb_' + 'a'.repeat(64),
    };
    const page = { origin: 'https://claude.ai', frameId: 0 };
    await send(paired, page, true);
    expect(state.key).toBeUndefined();
    await send(paired, { origin: dashboard, frameId: 0 }, true);
    expect(store.setAccessLevel).toHaveBeenCalledWith({
      accessLevel: 'TRUSTED_CONTEXTS',
    });
    const submitted = {
      type: 'submitted',
      characters: 7,
      text: 'private',
      scope: state.scope,
    };
    await send(submitted, page);
    expect(fetch).not.toHaveBeenCalled();
    await send({ type: 'site', provider: 'Claude', enabled: true });
    await send({ ...submitted, scope: 'old' }, page);
    expect(fetch).not.toHaveBeenCalled();
    await send({ type: 'history', enabled: true });
    fetch.mockRejectedValueOnce(Error('offline'));
    await send(submitted, page);
    await send({ type: 'status' });
    expect(state.queue).toHaveLength(1);
    expect(state.recent[0].text).toBe('private');
    await send(submitted, page);
    const status = await send({ type: 'status' });
    expect(status.pending).toBe(0);
    expect(status.key).toBeUndefined();
    const batch = JSON.parse(fetch.mock.calls[1][1].body as string);
    expect(batch).toHaveLength(2);
    expect(batch[0].eventId).toBe(
      JSON.parse(fetch.mock.calls[0][1].body as string)[0].eventId,
    );
    expect(Object.keys(batch[0]).sort()).toEqual([
      'characters',
      'eventId',
      'provider',
      'time',
    ]);
    await send({ type: 'history', enabled: false });
    expect(state.recent).toEqual([]);
    await send(paired, { origin: dashboard, frameId: 0 }, true);
    expect(state.scope).not.toBe(submitted.scope);
    expect(state.sites).toEqual({});
  });
});
