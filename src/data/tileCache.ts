/**
 * 標高タイルの IndexedDB キャッシュ。PNG のバイト列をそのまま保存し、404（未整備）も覚えておく。
 * 地理院の標高タイルはめったに更新されないので期限は設けず、VERSION を上げたら作り直す。
 */
const DB_NAME = 'sunpath-ar';
const STORE = 'dem-tiles';
const VERSION = 1;

export type CachedTile = { status: 'ok'; bytes: ArrayBuffer } | { status: 'missing' };

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve) => {
      if (typeof indexedDB === 'undefined') {
        resolve(null);
        return;
      }
      const req = indexedDB.open(DB_NAME, VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (db.objectStoreNames.contains(STORE)) db.deleteObjectStore(STORE);
        db.createObjectStore(STORE);
      };
      req.onsuccess = () => resolve(req.result);
      // プライベートブラウズなどで使えないときはキャッシュなしで動かす
      req.onerror = () => resolve(null);
    });
  }
  return dbPromise;
}

export async function getCachedTile(url: string): Promise<CachedTile | undefined> {
  const db = await openDb();
  if (!db) return undefined;
  return new Promise((resolve) => {
    const req = db.transaction(STORE, 'readonly').objectStore(STORE).get(url);
    req.onsuccess = () => resolve(req.result as CachedTile | undefined);
    req.onerror = () => resolve(undefined);
  });
}

export async function putCachedTile(url: string, value: CachedTile): Promise<void> {
  const db = await openDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(value, url);
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}

export async function countCachedTiles(): Promise<number> {
  const db = await openDb();
  if (!db) return 0;
  return new Promise((resolve) => {
    const req = db.transaction(STORE, 'readonly').objectStore(STORE).count();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(0);
  });
}
