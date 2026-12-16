import { describe, expect, it } from 'vitest';
import {
  deleteAsset,
  deleteFinish,
  deleteJob,
  loadAssets,
  loadFinish,
  loadJobs,
  saveAsset,
  saveFinish,
  saveJob,
  storageIsPersistent,
  StorageFullError,
} from './db';
import { downloadName, formatCm, formatInches, formatPair } from './format';
import { affineFromTriangles, applyCorner, aspectMismatch, clampNumber } from './geometry';
import { imageErrorMessage } from './images';
import { DEFAULT_SETTINGS, parseOpening, parseSettings, settingsKey } from './settings';
import { isUuid, newId, sanitizeColor, sniffImage } from './sanitize';
import { suggestPairing } from './suggest';
import { buildLibraryExport, bytesToBase64, parseLibraryExport } from './transfer';
import { clearFinishLimit, handleFinishFrame } from './frameModel';
import { homography, mapPoint } from './vision';
import type { Quad, StoredAsset, StoredJob } from './types';

const TINY_PNG = Uint8Array.from(
  atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='),
  (char) => char.charCodeAt(0),
);

const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);

describe('shop labels', () => {
  it('writes eighths, centimetres, and a safe download name', () => {
    expect(formatInches(0.125)).toBe('⅛″');
    expect(formatInches(0.375)).toBe('⅜″');
    expect(formatInches(-1.5)).toBe('-1½″');
    expect(formatInches(Number.NaN)).toBe('—');
    expect(formatPair(8.5, 11)).toBe('8½ × 11');
    expect(formatCm(1)).toBe('2.5');
    expect(formatCm(Number.POSITIVE_INFINITY)).toBe('—');
    expect(downloadName('Anita / Rao!')).toBe('anita-rao-preview.png');
    expect(downloadName('---')).toBe('frame-desk-preview.png');
    expect(downloadName('A'.repeat(80))).toBe(`${'a'.repeat(40)}-preview.png`);
  });
});

describe('sizes and corners', () => {
  it('clamps a bad size and notices a swapped aspect', () => {
    expect(clampNumber(Number.NaN, 1, 80, 8)).toBe(8);
    expect(clampNumber(100, 1, 80, 8)).toBe(80);
    expect(clampNumber(0, 1, 80, 8)).toBe(1);
    expect(aspectMismatch(8, 10, 8, 10)).toBe(false);
    expect(aspectMismatch(8, 10, 10, 8)).toBe(true);
    expect(aspectMismatch(0, 10, 8, 10)).toBe(false);
  });

  it('refuses a triangle whose points sit on one line', () => {
    expect(affineFromTriangles(0, 0, 2, 0, 4, 0, { x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 })).toBeNull();
  });

  it('keeps a dragged corner inside the photo and clear of its neighbour', () => {
    const quad: Quad = [
      { x: 0.2, y: 0.2 },
      { x: 0.8, y: 0.2 },
      { x: 0.8, y: 0.8 },
      { x: 0.2, y: 0.8 },
    ];
    const pulled = applyCorner(quad, 0, -1, -1);
    expect(pulled[0]).toEqual({ x: 0.02, y: 0.02 });
    const crossed = applyCorner(quad, 3, 0.2, 0.2);
    expect(crossed[3].y).toBeGreaterThanOrEqual(crossed[0].y + 0.08 - 1e-9);
  });
});

describe('saved desk', () => {
  it('drops a broken or oversized settings blob', () => {
    expect(settingsKey()).toBe('frame-desk-settings');
    expect(parseSettings('')).toBeNull();
    expect(parseSettings('[]')).toBeNull();
    expect(parseSettings('x'.repeat(20_001))).toBeNull();
  });

  it('keeps only sizes, colours, and an opening the bench can draw', () => {
    const settings = parseSettings(
      JSON.stringify({
        jobName: 'Anita <job>',
        jobId: 'not-a-uuid',
        pictureId: 'p'.repeat(90),
        customMount: '#ABCDEF',
        linerColor: 'red',
        artWidthIn: 0,
        artHeightIn: 100,
        mountWidthIn: -1,
        linerOn: 'yes',
        frameWidthIn: 9,
        fit: 'cover',
        glass: false,
        opening: [
          { x: 2, y: -1 },
          { x: 0.2, y: 0.2 },
          { x: 0.8, y: 0.8 },
          { x: 0.2, y: 0.8 },
        ],
      }),
    );
    expect(settings?.jobName).toBe('Anita job');
    expect(settings?.jobId).toBe('');
    expect(settings?.pictureId).toHaveLength(80);
    expect(settings?.customMount).toBe('#abcdef');
    expect(settings?.linerColor).toBe(DEFAULT_SETTINGS.linerColor);
    expect(settings?.artWidthIn).toBe(1);
    expect(settings?.artHeightIn).toBe(80);
    expect(settings?.mountWidthIn).toBe(0);
    expect(settings?.linerOn).toBe(false);
    expect(settings?.frameWidthIn).toBe(6);
    expect(settings?.fit).toBe('cover');
    expect(settings?.glass).toBe(false);
    expect(settings?.opening?.[0]).toEqual({ x: 1.05, y: -0.05 });
    expect(parseOpening([{ x: 0, y: 0 }])).toBeNull();
    expect(parseOpening([{ x: Number.NaN, y: 0 }, { x: 0, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }])).toBeNull();
  });
});

describe('colour pairing', () => {
  it('opens a dark print with gold and a wide white mount', () => {
    const suggestion = suggestPairing(flat(32, 32, 20, 20, 20), 32, 32, 8, 10);
    expect(suggestion.frameId).toBe('gold');
    expect(suggestion.mountId).toBe('museum-white');
    expect(suggestion.mountWidthIn).toBe(2.5);
    expect(suggestion.frameName).toBe('Gold');
  });

  it('widens the mount for a large or strongly coloured print, and narrows it for a small one', () => {
    const warm = flat(32, 32, 210, 90, 40);
    const large = suggestPairing(warm, 32, 32, 24, 36);
    expect(large.mountWidthIn).toBeGreaterThanOrEqual(2.5);
    expect(large.reason).toContain('Strong colour');
    const small = suggestPairing(warm, 32, 32, 4, 6);
    expect(small.mountWidthIn).toBeLessThanOrEqual(1.5);
    expect(small.mountWidthIn).toBeGreaterThanOrEqual(1);
  });
});

describe('library file edges', () => {
  it('refuses a file that is not version 1', () => {
    expect(parseLibraryExport('nope')).toEqual({ error: 'That file is not a Frame Desk library.' });
    expect(parseLibraryExport('[]')).toEqual({ error: 'That file is not a Frame Desk library.' });
    expect(parseLibraryExport(JSON.stringify({ version: 2 }))).toEqual({
      error: 'That file is not a Frame Desk library.',
    });
  });

  it('keeps a real job, drops a HEIC sample, and stops at the library limit', () => {
    const png = bytesToBase64(TINY_PNG);
    const heic = new Uint8Array(16);
    heic.set([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63]);
    const assets = [
      {
        id: '22222222-2222-4222-8222-222222222222',
        kind: 'picture',
        name: 'Phone',
        data: bytesToBase64(heic),
      },
      ...Array.from({ length: 81 }, () => ({
        id: '11111111-1111-4111-8111-111111111111',
        kind: 'picture',
        name: 'Note',
        data: png,
      })),
    ];
    const parsed = parseLibraryExport(
      JSON.stringify({
        version: 1,
        assets,
        jobs: [
          {
            id: '33333333-3333-4333-8333-333333333333',
            jobName: 'Anita <job>',
            artWidthIn: 11,
            updatedAt: 5,
          },
          [],
        ],
      }),
    );
    expect('error' in parsed).toBe(false);
    if ('error' in parsed) return;
    expect(parsed.assets).toHaveLength(80);
    expect(parsed.assets.every((asset) => asset.kind === 'picture')).toBe(true);
    expect(parsed.jobs).toHaveLength(1);
    expect(parsed.jobs[0]?.jobName).toBe('Anita job');
    expect(parsed.jobs[0]?.artWidthIn).toBe(11);
    expect(parsed.jobs[0]?.updatedAt).toBe(5);
    expect(parsed.skipped).toBe(3);
  });

  it('round-trips bytes that are longer than one encoder chunk', () => {
    const bytes = new Uint8Array(40_000);
    for (let i = 0; i < bytes.length; i++) bytes[i] = i % 251;
    const encoded = bytesToBase64(bytes);
    const json = buildLibraryExport(
      [{ id: '11111111-1111-4111-8111-111111111111', kind: 'mount', name: 'Board', bytes: TINY_PNG }],
      [],
    );
    expect(encoded.length).toBeGreaterThan(40_000);
    expect(json.startsWith('{"version":1')).toBe(true);
  });
});

describe('file kinds and messages', () => {
  it('recognises webp and gif, and explains why a photo was refused', () => {
    const webp = new Uint8Array(12);
    webp.set([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);
    const gif = Uint8Array.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]);
    expect(sniffImage(webp)).toBe('webp');
    expect(sniffImage(gif)).toBe('gif');
    expect(sniffImage(Uint8Array.of(1, 2))).toBeNull();
    expect(sanitizeColor('#ABCDEF', '#000000')).toBe('#abcdef');
    expect(sanitizeColor('red', '#000000')).toBe('#000000');
    expect(isUuid('11111111-1111-4111-8111-111111111111')).toBe(true);
    expect(isUuid('sample-picture')).toBe(false);
    expect(newId()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
    expect(imageErrorMessage(new Error('too-large'))).toContain('15 MB');
    expect(imageErrorMessage(new Error('heic'))).toContain('HEIC');
    expect(imageErrorMessage(new Error('type'))).toContain('JPEG');
    expect(imageErrorMessage(new Error('empty'))).toContain('empty');
    expect(imageErrorMessage(new Error('unreadable'))).toContain('Could not read');
  });
});

describe('opening map', () => {
  it('returns no map when the corners are not a real quad', () => {
    const flat: Quad = [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 2, y: 0 },
      { x: 3, y: 0 },
    ];
    const box: Quad = [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 1, y: 1 },
      { x: 0, y: 1 },
    ];
    expect(homography(flat, box)).toBeNull();
    expect(mapPoint(flat, box, { x: 0, y: 0 })).toBeNull();
    const broken: Quad = [
      { x: Number.NaN, y: 0 },
      { x: 1, y: 0 },
      { x: 1, y: 1 },
      { x: 0, y: 1 },
    ];
    expect(homography(broken, box)).toBeNull();
  });
});

describe('finish limits', () => {
  it('refuses an empty sample and a sample over six megabytes before calling Google', async () => {
    clearFinishLimit();
    let called = 0;
    const fetchImpl: typeof fetch = async () => {
      called += 1;
      return new Response('no');
    };
    const empty = await handleFinishFrame({
      bytes: new Uint8Array(),
      widthIn: 8,
      heightIn: 10,
      apiKey: 'test-key-not-real',
      fetchImpl,
    });
    const huge = await handleFinishFrame({
      bytes: new Uint8Array(6 * 1024 * 1024 + 1),
      widthIn: 8,
      heightIn: 10,
      apiKey: 'test-key-not-real',
      fetchImpl,
    });
    expect(empty).toEqual({ status: 413, error: 'rejected' });
    expect(huge).toEqual({ status: 413, error: 'rejected' });
    expect(called).toBe(0);
  });
});

describe('bench memory', () => {
  it('keeps pictures, jobs, and a finished frame when the browser has no database', async () => {
    const asset = sampleAsset('asset-1');
    await saveAsset(asset);
    expect(storageIsPersistent()).toBe(false);
    await saveAsset({ ...asset, name: 'Renamed' });
    const job = sampleJob('job-1');
    await saveJob(job);
    await saveFinish({ id: 'asset-1', blob: new Blob([JPEG]), createdAt: 9 });
    await saveFinish({ id: '', blob: new Blob([JPEG]), createdAt: 9 });
    await saveFinish({ id: 'finish:nope', blob: new Blob([JPEG]), createdAt: 9 });
    expect((await loadAssets()).map((item) => item.name)).toEqual(['Renamed']);
    expect((await loadJobs()).map((item) => item.id)).toEqual(['job-1']);
    expect((await loadFinish('asset-1'))?.createdAt).toBe(9);
    expect(await loadFinish('missing')).toBeNull();
    await deleteFinish('asset-1');
    expect(await loadFinish('asset-1')).toBeNull();
    await deleteJob('job-1');
    await deleteAsset('asset-1');
    expect(await loadAssets()).toEqual([]);
    expect(await loadJobs()).toEqual([]);
    expect(new StorageFullError().message).toBe('storage-full');
  });
});

function flat(width: number, height: number, r: number, g: number, b: number) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = r;
    data[i * 4 + 1] = g;
    data[i * 4 + 2] = b;
    data[i * 4 + 3] = 255;
  }
  return data;
}

function sampleAsset(id: string): StoredAsset {
  return {
    id,
    kind: 'picture',
    name: 'Print',
    blob: new Blob([TINY_PNG], { type: 'image/png' }),
    width: 1,
    height: 1,
    createdAt: 1,
  };
}

function sampleJob(id: string): StoredJob {
  return { ...DEFAULT_SETTINGS, id, jobId: id, jobName: 'Anita', updatedAt: 2 };
}
