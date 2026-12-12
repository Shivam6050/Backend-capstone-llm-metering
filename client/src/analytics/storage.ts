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
      const req = indexedDB.open('llm-meter-usage', 1);
      req.onupgradeneeded = () => {
        const store = req.result.createObjectStore('events', {
          keyPath: ['source', 'id'],
        });
        store.createIndex('time', 'time');
      };
      req.onsuccess = () => resolve(req.result);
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
      .transaction('events')
      .objectStore('events')
      .index('time')
      .getAll(IDBKeyRange.bound(from, to, false, true));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
export async function saveLocal(rows: Reading[]): Promise<number> {
  const db = await localDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('events', 'readwrite'),
      store = tx.objectStore('events');
    let added = 0;
    for (const row of rows) {
      const req = store.add({
        ...row,
        actorId: 'device',
        person: 'You',
        team: 'Personal',
      });
      req.onsuccess = () => {
        added++;
      };
      req.onerror = (e) => {
        if (req.error?.name === 'ConstraintError') {
          e.preventDefault();
          e.stopPropagation();
        }
      };
    }
    tx.oncomplete = () => resolve(added);
    tx.onabort = () =>
      reject(tx.error || Error('Device storage is unavailable.'));
  });
}
export async function readCloud(
  space: string,
  from: string,
  to: string,
  signal: AbortSignal,
) {
  const rows: Activity[] = [];
  let after: string | null = null;
  do {
    const query = new URLSearchParams({
      from,
      to,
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
