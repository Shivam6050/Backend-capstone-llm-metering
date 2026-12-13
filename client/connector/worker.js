const dashboard = 'https://backend-capstone-llm-metering-pied.vercel.app';
const providers = {
  'https://chatgpt.com': 'ChatGPT',
  'https://claude.ai': 'Claude',
};
const store = chrome.storage.local;
const ready = store.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
let sequence = Promise.resolve();
function serial(work) {
  const next = sequence.then(() => ready).then(work);
  sequence = next.catch(() => {});
  return next;
}
function configFor(state, provider) {
  return {
    enabled: !!state.key && !!state.sites?.[provider],
    scope: state.scope,
    history: !!state.history,
  };
}
async function broadcast(state) {
  const tabs = await chrome.tabs.query({});
  await Promise.all(
    tabs.map((tab) =>
      chrome.tabs
        .sendMessage(tab.id, {
          type: 'configChanged',
          config: {
            ...configFor(state, null),
            sites: state.sites || {},
            paired: !!state.key,
          },
        })
        .catch(() => {}),
    ),
  );
}
async function flush() {
  const { key, queue = [] } = await store.get(['key', 'queue']);
  if (!key || !queue.length) return;
  try {
    const batch = queue.slice(0, 100);
    const response = await fetch(dashboard + '/api/v1/collect/browser', {
      method: 'POST',
      credentials: 'omit',
      redirect: 'error',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + key,
      },
      body: JSON.stringify(batch),
      signal: AbortSignal.timeout(10000),
    });
    if (response.status === 401 || response.status === 403) {
      await store.set({
        error: 'Access expired. Reconnect from Data sources.',
        sites: {},
      });
      await store.remove('key');
      await broadcast(await store.get(null));
      return;
    }
    if (!response.ok) throw Error();
    const receipt = await response.json();
    if (!Number.isInteger(receipt.added)) throw Error();
    await store.set({
      queue: queue.slice(batch.length),
      lastSync: new Date().toISOString(),
      error: '',
    });
  } catch {
    await store.set({
      error: 'Offline or service unavailable. Queued counts will retry.',
    });
  }
}
function scheduleSync() {
  serial(flush).catch(() => {});
}
function maintainAlarm() {
  chrome.alarms.create('sync', { periodInMinutes: 1 });
}
chrome.runtime.onInstalled.addListener(maintainAlarm);
chrome.runtime.onStartup.addListener(maintainAlarm);
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'sync') scheduleSync();
});

chrome.runtime.onMessageExternal.addListener((msg, sender, reply) => {
  if (sender.origin !== dashboard || sender.frameId !== 0) return;
  if (msg.type === 'ping') {
    reply({ installed: true });
    return;
  }
  if (
    msg.type !== 'pair' ||
    !/^lmb_[a-f0-9]{64}$/.test(msg.key) ||
    typeof msg.workspace !== 'string'
  )
    return;
  serial(async () => {
    await store.set({
      key: msg.key,
      workspace: msg.workspace.slice(0, 100),
      scope: crypto.randomUUID(),
      sites: {},
      queue: [],
      recent: [],
      history: false,
      error: '',
      lastSync: '',
      dropped: 0,
    });
    await broadcast(await store.get(null));
    maintainAlarm();
    return { paired: true };
  }).then(reply, () => reply({ paired: false }));
  return true;
});

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  const popup = sender.url === chrome.runtime.getURL('popup.html');
  const provider = providers[sender.origin];
  if (!popup && (!provider || sender.frameId !== 0)) return;
  serial(async () => {
    const state = await store.get(null);
    if (!popup) {
      const cfg = configFor(state, provider);
      if (msg.type === 'config') return cfg;
      if (msg.type !== 'submitted' || !cfg.enabled || msg.scope !== cfg.scope)
        return;
      if (
        !Number.isInteger(msg.characters) ||
        msg.characters < 1 ||
        msg.characters > 4000000
      )
        return;
      const row = {
        eventId: crypto.randomUUID(),
        time: new Date().toISOString(),
        provider,
        characters: msg.characters,
      };
      const queue = [...(state.queue || []), row];
      const changes = {
        queue: queue.slice(-1000),
        dropped: (state.dropped || 0) + Math.max(0, queue.length - 1000),
      };
      if (state.history && typeof msg.text === 'string')
        changes.recent = [
          { provider, text: msg.text.slice(0, 8000), time: row.time },
          ...(state.recent || []),
        ].slice(0, 10);
      await store.set(changes);
      scheduleSync();
      return;
    }
    if (msg.type === 'status')
      return {
        paired: !!state.key,
        workspace: state.workspace,
        sites: state.sites || {},
        history: !!state.history,
        recent: state.recent || [],
        pending: state.queue?.length || 0,
        error: state.error,
        lastSync: state.lastSync,
        dropped: state.dropped || 0,
      };
    if (msg.type === 'disconnect') await store.clear();
    else if (msg.type === 'history')
      await store.set({
        history: msg.enabled === true,
        ...(!msg.enabled && { recent: [] }),
      });
    else if (
      msg.type === 'site' &&
      state.key &&
      Object.values(providers).includes(msg.provider)
    ) {
      await store.set({
        sites: { ...state.sites, [msg.provider]: msg.enabled === true },
      });
    } else return;
    await broadcast(await store.get(null));
    return { ok: true };
  }).then(reply, () => reply({ error: 'Connector storage unavailable.' }));
  return true;
});
