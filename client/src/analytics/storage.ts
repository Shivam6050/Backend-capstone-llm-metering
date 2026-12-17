import { sameMeterReading } from '../../../shared/usage';
import { Activity, Reading } from './data';
export interface Space {
  id: string;
  name: string;
  personal: boolean;
  owner: boolean;
}
export async function api<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch('/api/v1/workspaces' + path, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...options?.headers },
    cache: 'no-store',
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw Error(
      body.message || 'Workspace request failed (' + response.status + ').',
    );
  }
  return response.status === 204 ? (undefined as T) : response.json();
}
let connection: Promise<IDBDatabase> | undefined;
function localDB() {
  if (!connection)
    connection = new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open('llm-meter-usage', 2);
      req.onupgradeneeded = () => {
        const db = req.result;
        const store = db.createObjectStore('providerEvents', { keyPath: ['source', 'providerKey', 'id'] });
        store.createIndex('time', 'time');
        if (db.objectStoreNames.contains('events')) {
          const old = req.transaction!.objectStore('events').openCursor();
          old.onsuccess = () => {
            const cursor = old.result;
            if (!cursor) { db.deleteObjectStore('events'); return; }
            store.put({ ...cursor.value, providerKey: cursor.value.provider.toLowerCase() });
            cursor.continue();
          };
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => { db.close(); connection = undefined; };
        resolve(db);
      };
      req.onerror = () => reject(req.error);
    }).catch((e) => {
      connection = undefined;
      throw e;
    });
  return connection;
}
export async function readLocal(from: string, to: string): Promise<Activity[]> {
  const db = await localDB();
  return new Promise((resolve, reject) => {
    const req = db
      .transaction('providerEvents')
      .objectStore('providerEvents')
      .index('time')
      .getAll(IDBKeyRange.bound(from, to, false, true));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
export async function saveLocal(rows: Reading[]): Promise<number> {
  const db = await localDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('providerEvents', 'readwrite'),
      store = tx.objectStore('providerEvents');
    let added = 0;
    for (const row of rows) {
      const providerKey = row.provider.toLowerCase();
      const existing = store.get([row.source, providerKey, row.id]);
      existing.onsuccess = () => {
        if (existing.result) {
          if (row.source === 'Usage export' && !sameMeterReading(existing.result, row)) {
            reject(Error('Conflicting usage for ' + row.provider + ' event ' + row.id));
            tx.abort();
          }
          return;
        }
        store.add({ ...row, providerKey, actorId: 'device', person: 'You', team: 'Personal' });
        added++;
      };
    }
    tx.oncomplete = () => resolve(added);
    tx.onabort = () =>
      reject(tx.error || Error('Device storage is unavailable.'));
  });
}
async function readFeed(
  space: string,
  from: string,
  to: string,
  signal: AbortSignal,
  feed: string,
) {
  const rows: Activity[] = [];
  let after: string | null = null;
  do {
    const query = new URLSearchParams({
      from,
      to,
      feed,
      ...(after ? { after } : {}),
    });
    const page: { rows: Activity[]; after: string | null } = await api(
      '/' + space + '/events?' + query,
      { signal },
    );
    rows.push(...page.rows);
    after = page.after;
  } while (after);
  return rows;
}

export async function readCloud(space: string, from: string, to: string, signal: AbortSignal) {
  const feeds = await Promise.all(['imports', 'runtime'].map(feed => readFeed(space, from, to, signal, feed)));
  return feeds.flat();
}
