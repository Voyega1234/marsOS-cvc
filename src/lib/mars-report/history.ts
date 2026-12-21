/**
 * Mars Report: conversations are kept in this browser only (IndexedDB), one database per user. Nothing is stored on the
 * server. Every function fails softly: without storage (private window) the page works, only the history is empty.
 */
import type { Thread, ThreadMeta } from "./thread";

const KEEP = 50;
const THREADS = "threads";
const META = "meta";

function open(userId: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(`mars-report-${userId}`, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(THREADS, { keyPath: "id" });
      req.result.createObjectStore(META, { keyPath: "id" }); // the list, without the reports themselves
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

const result = <T>(r: IDBRequest<T>) => new Promise<T>((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
const finished = (tx: IDBTransaction) => new Promise<void>((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onerror = tx.onabort = () => reject(tx.error); });

async function withDb<T>(userId: string, fallback: T, fn: (db: IDBDatabase) => Promise<T>): Promise<T> {
  let db: IDBDatabase | null = null;
  try {
    db = await open(userId);
    return await fn(db);
  } catch (e) {
    console.warn("[mars-report] history unavailable:", e);
    return fallback;
  } finally {
    db?.close();
  }
}

export function listThreads(userId: string): Promise<ThreadMeta[]> {
  return withDb(userId, [], async (db) => {
    const all = await result(db.transaction(META).objectStore(META).getAll() as IDBRequest<ThreadMeta[]>);
    return all.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  });
}

export function loadThread(userId: string, id: string): Promise<Thread | null> {
  return withDb<Thread | null>(userId, null, async (db) => (await result(db.transaction(THREADS).objectStore(THREADS).get(id) as IDBRequest<Thread | undefined>)) ?? null);
}

export function saveThread(userId: string, t: Thread): Promise<boolean> {
  return withDb(userId, false, async (db) => {
    const old = (await result(db.transaction(META).objectStore(META).getAll() as IDBRequest<ThreadMeta[]>))
      .filter((m) => m.id !== t.id)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(KEEP - 1);
    const tx = db.transaction([THREADS, META], "readwrite");
    tx.objectStore(THREADS).put(t);
    tx.objectStore(META).put({ id: t.id, title: t.title, updatedAt: t.updatedAt } satisfies ThreadMeta);
    for (const m of old) {
      tx.objectStore(THREADS).delete(m.id);
      tx.objectStore(META).delete(m.id);
    }
    await finished(tx);
    return true;
  });
}

export function deleteThread(userId: string, id: string): Promise<boolean> {
  return withDb(userId, false, async (db) => {
    const tx = db.transaction([THREADS, META], "readwrite");
    tx.objectStore(THREADS).delete(id);
    tx.objectStore(META).delete(id);
    await finished(tx);
    return true;
  });
}
