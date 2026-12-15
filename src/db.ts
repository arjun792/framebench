import type { StoredAsset, StoredJob } from './types';

const DB_NAME = 'frame-desk';
const DB_VERSION = 1;

export class StorageFullError extends Error {
  constructor() {
    super('storage-full');
    this.name = 'StorageFullError';
  }
}

type Memory = { assets: StoredAsset[]; jobs: StoredJob[] };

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
    return;
  }
  await request(store(db, 'assets', 'readwrite').delete(id));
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
    memory = memory ?? { assets: [], jobs: [] };
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('assets')) db.createObjectStore('assets', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('jobs')) db.createObjectStore('jobs', { keyPath: 'id' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => {
      persistent = false;
      memory = memory ?? { assets: [], jobs: [] };
      resolve(null);
    };
  });
}

function store(db: IDBDatabase, name: 'assets' | 'jobs', mode: IDBTransactionMode = 'readonly') {
  return db.transaction(name, mode).objectStore(name);
}

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function ensureMemory(): Memory {
  memory = memory ?? { assets: [], jobs: [] };
  return memory;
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
