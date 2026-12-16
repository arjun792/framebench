import type { StoredAsset, StoredJob } from './types';

const DB_NAME = 'frame-desk';
const DB_VERSION = 1;

function finishKey(id: string): string {
  return `finish:${id}`;
}

export class StorageFullError extends Error {
  constructor() {
    super('storage-full');
    this.name = 'StorageFullError';
  }
}

export type StoredFinish = { id: string; blob: Blob; createdAt: number };

type Memory = { assets: StoredAsset[]; jobs: StoredJob[]; finishes: StoredFinish[] };

let dbPromise: Promise<IDBDatabase | null> | null = null;
let memory: Memory | null = null;
let persistent = true;

export function storageIsPersistent(): boolean {
  return persistent;
}

export async function loadAssets(): Promise<StoredAsset[]> {
  const db = await database();
  if (!db) return memory?.assets.slice() ?? [];
  const rows = await request<StoredAsset[]>(store(db, 'assets').getAll());
  return rows.filter(isAsset);
}

export async function saveAsset(asset: StoredAsset): Promise<void> {
  const db = await database();
  if (!db) {
    const bucket = ensureMemory();
    const index = bucket.assets.findIndex((item) => item.id === asset.id);
    if (index >= 0) bucket.assets[index] = asset;
    else bucket.assets.push(asset);
    return;
  }
  try {
    await request(store(db, 'assets', 'readwrite').put(asset));
  } catch (error) {
    throw normalizeStoreError(error);
  }
}

export async function deleteAsset(id: string): Promise<void> {
  const db = await database();
  if (!db) {
    const bucket = ensureMemory();
    bucket.assets = bucket.assets.filter((item) => item.id !== id);
    bucket.finishes = bucket.finishes.filter((item) => item.id !== id);
    return;
  }
  const tx = db.transaction('assets', 'readwrite');
  tx.objectStore('assets').delete(id);
  tx.objectStore('assets').delete(finishKey(id));
  await transactionDone(tx);
}

export async function loadFinish(id: string): Promise<StoredFinish | null> {
  const db = await database();
  if (!db) return ensureMemory().finishes.find((item) => item.id === id) ?? null;
  const row = await request<FinishRow | undefined>(store(db, 'assets').get(finishKey(id)));
  return row && isFinishRow(row) ? { id: row.sourceId, blob: row.blob, createdAt: row.createdAt } : null;
}

export async function saveFinish(finish: StoredFinish): Promise<void> {
  if (!isFinish(finish)) return;
  const db = await database();
  if (!db) {
    const bucket = ensureMemory();
    const index = bucket.finishes.findIndex((item) => item.id === finish.id);
    if (index >= 0) bucket.finishes[index] = finish;
    else bucket.finishes.push(finish);
    return;
  }
  const row: FinishRow = {
    id: finishKey(finish.id),
    sourceId: finish.id,
    blob: finish.blob,
    createdAt: finish.createdAt,
  };
  try {
    await request(store(db, 'assets', 'readwrite').put(row));
  } catch (error) {
    throw normalizeStoreError(error);
  }
}

export async function deleteFinish(id: string): Promise<void> {
  const db = await database();
  if (!db) {
    const bucket = ensureMemory();
    bucket.finishes = bucket.finishes.filter((item) => item.id !== id);
    return;
  }
  await request(store(db, 'assets', 'readwrite').delete(finishKey(id)));
}

export async function loadJobs(): Promise<StoredJob[]> {
  const db = await database();
  if (!db) return memory?.jobs.slice() ?? [];
  const rows = await request<StoredJob[]>(store(db, 'jobs').getAll());
  return rows.filter((row) => row && typeof row.id === 'string');
}

export async function saveJob(job: StoredJob): Promise<void> {
  const db = await database();
  if (!db) {
    const bucket = ensureMemory();
    const index = bucket.jobs.findIndex((item) => item.id === job.id);
    if (index >= 0) bucket.jobs[index] = job;
    else bucket.jobs.push(job);
    return;
  }
  try {
    await request(store(db, 'jobs', 'readwrite').put(job));
  } catch (error) {
    throw normalizeStoreError(error);
  }
}

export async function deleteJob(id: string): Promise<void> {
  const db = await database();
  if (!db) {
    const bucket = ensureMemory();
    bucket.jobs = bucket.jobs.filter((item) => item.id !== id);
    return;
  }
  await request(store(db, 'jobs', 'readwrite').delete(id));
}

function database(): Promise<IDBDatabase | null> {
  if (!dbPromise) dbPromise = openDatabase();
  return dbPromise;
}

function openDatabase(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    persistent = false;
    memory = memory ?? { assets: [], jobs: [], finishes: [] };
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = (db: IDBDatabase | null) => {
      if (settled) {
        db?.close();
        return;
      }
      settled = true;
      resolve(db);
    };
    const timer = setTimeout(() => {
      persistent = false;
      memory = memory ?? { assets: [], jobs: [], finishes: [] };
      finish(null);
    }, 2000);
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('assets')) db.createObjectStore('assets', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('jobs')) db.createObjectStore('jobs', { keyPath: 'id' });
    };
    request.onsuccess = () => {
      clearTimeout(timer);
      finish(request.result);
    };
    request.onerror = () => {
      clearTimeout(timer);
      persistent = false;
      memory = memory ?? { assets: [], jobs: [], finishes: [] };
      finish(null);
    };
  });
}

type FinishRow = { id: string; sourceId: string; blob: Blob; createdAt: number };

function store(db: IDBDatabase, name: 'assets' | 'jobs', mode: IDBTransactionMode = 'readonly') {
  return db.transaction(name, mode).objectStore(name);
}

function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('storage-failed'));
  });
}

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function ensureMemory(): Memory {
  memory = memory ?? { assets: [], jobs: [], finishes: [] };
  return memory;
}

function isFinish(value: StoredFinish): boolean {
  return Boolean(
    value &&
      typeof value.id === 'string' &&
      value.id.length > 0 &&
      value.id.length < 80 &&
      !value.id.startsWith('finish:') &&
      value.blob instanceof Blob &&
      typeof value.createdAt === 'number',
  );
}

function isFinishRow(value: FinishRow): boolean {
  return Boolean(
    value &&
      typeof value.sourceId === 'string' &&
      value.blob instanceof Blob &&
      typeof value.createdAt === 'number',
  );
}

function isAsset(value: StoredAsset): boolean {
  return Boolean(
    value &&
      typeof value.id === 'string' &&
      (value.kind === 'picture' ||
        value.kind === 'moulding' ||
        value.kind === 'frame-photo' ||
        value.kind === 'mount') &&
      value.blob instanceof Blob,
  );
}

function normalizeStoreError(error: unknown): Error {
  if (error instanceof DOMException && (error.name === 'QuotaExceededError' || error.name === 'NS_ERROR_DOM_QUOTA_REACHED')) {
    return new StorageFullError();
  }
  return new Error('storage-failed');
}
