import type { HistoryRow } from './parse';

async function transact<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => () => T,
): Promise<T> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open('llm-meter-personal-history', 1);
    req.onupgradeneeded = () => {
      req.result
        .createObjectStore('messages', {
          keyPath: ['provider', 'conversationId', 'id'],
        })
        .createIndex('time', 'time');
    };
    req.onerror = () => reject(req.error);
    req.onsuccess = () => resolve(req.result);
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction('messages', mode);
      tx.onabort = () =>
        reject(tx.error || Error('Local storage is unavailable.'));
      const result = run(tx.objectStore('messages'));
      tx.oncomplete = () => resolve(result());
    });
  } finally {
    db.close();
  }
}

export function loadHistory(from: string, to: string) {
  return transact('readonly', (store) => {
    const req = store
      .index('time')
      .getAll(IDBKeyRange.bound(from, to, false, true));
    const total = store.count();
    const recent = store.index('time').openKeyCursor(null, 'prev');
    return () => ({
      rows: req.result as HistoryRow[],
      total: total.result,
      latest: recent.result?.key as string | undefined,
    });
  });
}
export function saveHistory(rows: HistoryRow[]) {
  return transact('readwrite', (store) => {
    let added = 0,
      updated = 0;
    for (const row of rows) {
      const req = store.get([row.provider, row.conversationId, row.id]);
      req.onsuccess = () => {
        const old = req.result as HistoryRow | undefined;
        if (!old) {
          store.add(row);
          added++;
        } else if (
          old.title !== row.title ||
          old.input !== row.input ||
          old.output !== row.output ||
          old.time !== row.time ||
          old.role !== row.role
        ) {
          store.put(row);
          updated++;
        }
      };
    }
    return () => ({ added, updated, unchanged: rows.length - added - updated });
  });
}
export function clearHistory() {
  return transact('readwrite', (store) => {
    store.clear();
    return () => undefined;
  });
}
