import { MAX_JOBS, MAX_LIBRARY, RESERVED_IDS } from './presets';
import { isUuid, sanitizeLabel, sanitizeName, sniffImage } from './sanitize';
import { parseOpening, parseSettings } from './settings';
import type { AssetKind, Quad, StoredJob } from './types';

export type ImportedAsset = {
  id: string;
  kind: AssetKind;
  name: string;
  bytes: Uint8Array;
};

export type LibraryImport = {
  assets: ImportedAsset[];
  jobs: StoredJob[];
  skipped: number;
};

const KINDS = new Set<AssetKind>(['picture', 'moulding', 'frame-photo', 'mount']);

export function parseLibraryExport(text: string): LibraryImport | { error: string } {
  if (text.length > 80_000_000) return { error: 'That library file is too large.' };
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { error: 'That file is not a Frame Desk library.' };
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { error: 'That file is not a Frame Desk library.' };
  }
  const root = data as Record<string, unknown>;
  if (root.version !== 1) return { error: 'That file is not a Frame Desk library.' };

  const assets: ImportedAsset[] = [];
  let skipped = 0;
  const rawAssets = Array.isArray(root.assets) ? root.assets : [];
  for (const item of rawAssets) {
    if (assets.length >= MAX_LIBRARY) {
      skipped += 1;
      continue;
    }
    const parsed = parseAsset(item);
    if (!parsed) {
      skipped += 1;
      continue;
    }
    assets.push(parsed);
  }

  const jobs: StoredJob[] = [];
  const rawJobs = Array.isArray(root.jobs) ? root.jobs : [];
  for (const item of rawJobs) {
    if (jobs.length >= MAX_JOBS) {
      skipped += 1;
      continue;
    }
    const parsed = parseJob(item);
    if (!parsed) {
      skipped += 1;
      continue;
    }
    jobs.push(parsed);
  }

  return { assets, jobs, skipped };
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    const slice = bytes.subarray(i, i + chunk);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function buildLibraryExport(
  assets: { id: string; kind: AssetKind; name: string; bytes: Uint8Array }[],
  jobs: StoredJob[],
): string {
  return JSON.stringify({
    version: 1,
    assets: assets.map((asset) => ({
      id: asset.id,
      kind: asset.kind,
      name: asset.name,
      data: bytesToBase64(asset.bytes),
    })),
    jobs,
  });
}

function parseAsset(value: unknown): ImportedAsset | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (typeof record.kind !== 'string' || !KINDS.has(record.kind as AssetKind)) return null;
  if (typeof record.data !== 'string' || record.data.length > 18_000_000) return null;
  if (!/^[A-Za-z0-9+/=\s]+$/.test(record.data)) return null;
  const bytes = decodeBase64(record.data);
  if (!bytes || bytes.length < 16) return null;
  const sniffed = sniffImage(bytes);
  if (sniffed !== 'jpeg' && sniffed !== 'png' && sniffed !== 'webp' && sniffed !== 'gif') return null;
  const rawId = typeof record.id === 'string' ? record.id : '';
  const id = isUuid(rawId) && !RESERVED_IDS.has(rawId) ? rawId : '';
  const name = sanitizeName(typeof record.name === 'string' ? record.name : 'Untitled');
  return { id, kind: record.kind as AssetKind, name, bytes };
}

function parseJob(value: unknown): StoredJob | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const settings = parseSettings(JSON.stringify(record));
  if (!settings) return null;
  const rawId = typeof record.id === 'string' ? record.id : '';
  const id = isUuid(rawId) ? rawId : '';
  const opening = parseOpening(record.opening);
  return {
    ...settings,
    id,
    jobId: id,
    jobName: sanitizeLabel(settings.jobName) || 'Imported job',
    opening: opening as Quad | null,
    updatedAt: typeof record.updatedAt === 'number' && Number.isFinite(record.updatedAt) ? record.updatedAt : Date.now(),
  };
}

function decodeBase64(value: string): Uint8Array | null {
  try {
    const binary = atob(value.replace(/\s/g, ''));
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}
