import { clampNumber } from './geometry';
import { CUSTOM_MOUNT_ID, SAMPLE_PICTURE_ID } from './presets';
import { isUuid, sanitizeColor, sanitizeLabel } from './sanitize';
import type { DeskSettings, FitMode, Quad } from './types';

export const DEFAULT_SETTINGS: DeskSettings = {
  jobName: '',
  jobId: '',
  pictureId: SAMPLE_PICTURE_ID,
  frameId: 'walnut',
  mountId: 'cream',
  customMount: '#f3e6c8',
  linerColor: '#2a2a2a',
  artWidthIn: 8,
  artHeightIn: 10,
  mountWidthIn: 2,
  linerOn: false,
  linerRevealIn: 0.25,
  frameWidthIn: 1,
  fit: 'contain',
  glass: true,
  opening: null,
};

const SETTINGS_KEY = 'frame-desk-settings';

export function settingsKey(): string {
  return SETTINGS_KEY;
}

export function parseSettings(text: string): DeskSettings | null {
  if (!text || text.length > 20_000) return null;
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const record = data as Record<string, unknown>;
  const fit: FitMode = record.fit === 'cover' ? 'cover' : 'contain';
  const jobId = typeof record.jobId === 'string' && (record.jobId === '' || isUuid(record.jobId))
    ? record.jobId
    : '';
  return {
    jobName: typeof record.jobName === 'string' ? sanitizeLabel(record.jobName) : '',
    jobId,
    pictureId: typeof record.pictureId === 'string' ? record.pictureId.slice(0, 80) : DEFAULT_SETTINGS.pictureId,
    frameId: typeof record.frameId === 'string' ? record.frameId.slice(0, 80) : DEFAULT_SETTINGS.frameId,
    mountId: typeof record.mountId === 'string' ? record.mountId.slice(0, 80) : DEFAULT_SETTINGS.mountId,
    customMount: sanitizeColor(
      typeof record.customMount === 'string' ? record.customMount : '',
      DEFAULT_SETTINGS.customMount,
    ),
    linerColor: sanitizeColor(
      typeof record.linerColor === 'string' ? record.linerColor : '',
      DEFAULT_SETTINGS.linerColor,
    ),
    artWidthIn: clampNumber(asNumber(record.artWidthIn), 1, 80, DEFAULT_SETTINGS.artWidthIn),
    artHeightIn: clampNumber(asNumber(record.artHeightIn), 1, 80, DEFAULT_SETTINGS.artHeightIn),
    mountWidthIn: clampNumber(asNumber(record.mountWidthIn), 0, 8, DEFAULT_SETTINGS.mountWidthIn),
    linerOn: record.linerOn === true,
    linerRevealIn: clampNumber(asNumber(record.linerRevealIn), 0.125, 2, DEFAULT_SETTINGS.linerRevealIn),
    frameWidthIn: clampNumber(asNumber(record.frameWidthIn), 0.25, 6, DEFAULT_SETTINGS.frameWidthIn),
    fit,
    glass: record.glass !== false,
    opening: parseOpening(record.opening),
  };
}

export function parseOpening(value: unknown): Quad | null {
  if (!Array.isArray(value) || value.length !== 4) return null;
  const points: { x: number; y: number }[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
    const point = item as Record<string, unknown>;
    const x = asNumber(point.x);
    const y = asNumber(point.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    points.push({
      x: Math.min(1.05, Math.max(-0.05, x)),
      y: Math.min(1.05, Math.max(-0.05, y)),
    });
  }
  return points as Quad;
}

function asNumber(value: unknown): number {
  return typeof value === 'number' ? value : Number.NaN;
}

export { CUSTOM_MOUNT_ID };
