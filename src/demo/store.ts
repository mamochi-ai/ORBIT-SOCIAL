/**
 * デモの保存先：ブラウザの IndexedDB（本番DBとは完全に分離）。
 * IndexedDB が使えない環境ではメモリのみ（再読み込みで初期化）。
 */
import type { Snapshot } from "@/core/memoryRepo";

const DB = "orbit-social-demo";
const STORE = "kv";
export interface DemoState {
  schema: 1;
  snapshot: Snapshot;
  clock: number;
  remote: unknown[];
  savedAt: number;
}

function open(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
  });
}

export async function loadDemo(): Promise<DemoState | null> {
  const db = await open();
  if (!db) return null;
  return new Promise((resolve) => {
    const tx = db.transaction(STORE, "readonly");
    const req = tx.objectStore(STORE).get("state");
    req.onsuccess = () => resolve((req.result as DemoState | undefined)?.schema === 1 ? (req.result as DemoState) : null);
    req.onerror = () => resolve(null);
  });
}

export async function saveDemo(state: DemoState): Promise<void> {
  const db = await open();
  if (!db) return;
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(state, "state");
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function clearDemo(): Promise<void> {
  const db = await open();
  if (!db) return;
  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).delete("state");
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
  });
}
