import { describe, expect, it } from 'vitest';
import { affineFromTriangles, applyAffine, applyCorner, outsideSize } from './geometry';
import { formatInches, formatPair } from './format';
import { SAMPLE_OPENING, SAMPLE_OUTER } from './presets';
import { sanitizeLabel, sanitizeName, sniffImage } from './sanitize';
import { parseSettings } from './settings';
import { suggestPairing } from './suggest';
import { buildLibraryExport, parseLibraryExport } from './transfer';
import type { Quad } from './types';
import { detectFrameOpening, mapPoint } from './vision';

const TINY_PNG = Uint8Array.from(
  atob(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  ),
  (char) => char.charCodeAt(0),
);

describe('inches', () => {
  it('labels the widths a shop actually cuts', () => {
    expect(formatInches(1.5)).toBe('1½″');
    expect(formatInches(2)).toBe('2″');
    expect(formatInches(0.25)).toBe('¼″');
    expect(formatInches(1.25)).toBe('1¼″');
    expect(formatPair(14, 16)).toBe('14 × 16');
  });

  it('adds the mount and frame once on each side', () => {
    expect(outsideSize(8, 10, 2, 1)).toEqual({ w: 14, h: 16 });
  });
});

describe('names and files', () => {
  it('strips paths and markup from filenames', () => {
    expect(sanitizeName('../../etc/passwd.png')).toBe('passwd');
    expect(sanitizeName('Anita portrait.jpg')).toBe('Anita portrait');
    expect(sanitizeName('<script>alert(1)</script>.jpg')).toBe('script');
    expect(sanitizeName('')).toBe('Untitled');
    expect(sanitizeLabel('Mrs. Rao <file>')).toBe('Mrs. Rao file');
  });

  it('trusts file signatures, not the extension', () => {
    expect(sniffImage(Uint8Array.of(0xff, 0xd8, 0xff, 0x00))).toBe('jpeg');
    expect(sniffImage(TINY_PNG)).toBe('png');
    expect(sniffImage(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toBeNull();
    const heic = new Uint8Array(16);
    heic.set([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63]);
    expect(sniffImage(heic)).toBe('heic');
  });
});

describe('frame opening', () => {
  it('finds an off-centre opening instead of the outer moulding', () => {
    const opening: Quad = [
      { x: 0.32, y: 0.28 },
      { x: 0.74, y: 0.28 },
      { x: 0.74, y: 0.72 },
      { x: 0.32, y: 0.72 },
    ];
    const outer: Quad = [
      { x: 0.1, y: 0.08 },
      { x: 0.9, y: 0.08 },
      { x: 0.9, y: 0.92 },
      { x: 0.1, y: 0.92 },
    ];
    const image = paintScene(240, 180, outer, opening);
    const result = detectFrameOpening(image.data, image.width, image.height);
    expect(maxCornerError(result.quad, opening)).toBeLessThan(0.06);
    expect(result.confidence).toBeGreaterThan(0.35);
  });

  it('follows a tilted opening', () => {
    const image = paintScene(320, 240, SAMPLE_OUTER, SAMPLE_OPENING);
    const result = detectFrameOpening(image.data, image.width, image.height);
    expect(maxCornerError(result.quad, SAMPLE_OPENING)).toBeLessThan(0.08);
  });

  it('stays uncertain on a blank wall', () => {
    const data = new Uint8ClampedArray(80 * 80 * 4);
    data.fill(140);
    for (let i = 3; i < data.length; i += 4) data[i] = 255;
    const result = detectFrameOpening(data, 80, 80);
    expect(result.confidence).toBeLessThan(0.45);
  });
});

describe('geometry', () => {
  it('maps a quad through a homography and back', () => {
    const src: Quad = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 20 },
      { x: 0, y: 20 },
    ];
    const dst: Quad = [
      { x: 2, y: 1 },
      { x: 30, y: 4 },
      { x: 28, y: 40 },
      { x: 3, y: 36 },
    ];
    for (let i = 0; i < 4; i++) {
      const forward = mapPoint(src, dst, src[i]);
      expect(forward).not.toBeNull();
      expect(forward!.x).toBeCloseTo(dst[i].x, 4);
      expect(forward!.y).toBeCloseTo(dst[i].y, 4);
    }
  });

  it('builds an affine map from three corners', () => {
    const affine = affineFromTriangles(0, 0, 1, 0, 0, 1, { x: 5, y: 5 }, { x: 9, y: 6 }, { x: 6, y: 10 });
    expect(affine).not.toBeNull();
    expect(applyAffine(affine!, 0, 0)).toEqual({ x: 5, y: 5 });
    expect(applyAffine(affine!, 1, 0).x).toBeCloseTo(9);
    expect(applyAffine(affine!, 0, 1).y).toBeCloseTo(10);
  });

  it('keeps dragged corners from crossing', () => {
    const quad: Quad = [
      { x: 0.2, y: 0.2 },
      { x: 0.8, y: 0.2 },
      { x: 0.8, y: 0.8 },
      { x: 0.2, y: 0.8 },
    ];
    const next = applyCorner(quad, 1, 0.1, 0.2);
    expect(next[1].x).toBeGreaterThan(next[0].x);
  });
});

describe('pairing', () => {
  it('puts a warm picture in wood and cream', () => {
    const pixels = flatColor(48, 48, 210, 90, 40);
    const suggestion = suggestPairing(pixels, 48, 48, 8, 10);
    expect(['walnut', 'oak']).toContain(suggestion.frameId);
    expect(suggestion.mountId).toBe('cream');
    expect(suggestion.reason.includes('<')).toBe(false);
  });

  it('puts a cool picture in a black frame', () => {
    const pixels = flatColor(48, 48, 40, 80, 190);
    const suggestion = suggestPairing(pixels, 48, 48, 8, 10);
    expect(suggestion.frameId).toBe('black');
    expect(suggestion.mountId).toBe('museum-white');
  });
});

describe('library file', () => {
  it('rejects markup and keeps a real png', () => {
    const png = btoa(String.fromCharCode(...TINY_PNG));
    const raw = JSON.stringify({
      version: 1,
      assets: [
        { id: 'not-a-uuid', kind: 'picture', name: '<b>Anita</b>', data: png },
        {
          id: '11111111-1111-4111-8111-111111111111',
          kind: 'picture',
          name: 'note',
          data: btoa('<svg></svg>'),
        },
      ],
      jobs: [],
      __proto__: { polluted: true },
    });
    const parsed = parseLibraryExport(raw);
    expect('error' in parsed).toBe(false);
    if ('error' in parsed) return;
    expect(parsed.assets).toHaveLength(1);
    expect(parsed.assets[0]?.id).toBe('');
    expect(parsed.assets[0]?.name).toBe('b');
    expect(parsed.skipped).toBe(1);
    expect(({} as { polluted?: boolean }).polluted).toBeUndefined();
  });

  it('round-trips a library', () => {
    const json = buildLibraryExport(
      [{ id: '11111111-1111-4111-8111-111111111111', kind: 'mount', name: 'Linen', bytes: TINY_PNG }],
      [],
    );
    const parsed = parseLibraryExport(json);
    expect('error' in parsed).toBe(false);
    if ('error' in parsed) return;
    expect(parsed.assets[0]?.kind).toBe('mount');
    expect(Array.from(parsed.assets[0]?.bytes ?? [])).toEqual(Array.from(TINY_PNG));
  });

  it('ignores a broken settings blob', () => {
    expect(parseSettings('not json')).toBeNull();
    const settings = parseSettings(JSON.stringify({ artWidthIn: 11, artHeightIn: 14, mountWidthIn: 1.5, fit: 'cover' }));
    expect(settings?.artWidthIn).toBe(11);
    expect(settings?.mountWidthIn).toBe(1.5);
    expect(settings?.fit).toBe('cover');
  });
});

function flatColor(width: number, height: number, r: number, g: number, b: number) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = r;
    data[i * 4 + 1] = g;
    data[i * 4 + 2] = b;
    data[i * 4 + 3] = 255;
  }
  return data;
}

function paintScene(width: number, height: number, outer: Quad, opening: Quad) {
  const data = flatColor(width, height, 190, 186, 178);
  fillQuad(data, width, height, outer, [50, 32, 20]);
  fillQuad(data, width, height, opening, [236, 232, 224]);
  return { data, width, height };
}

function fillQuad(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  quad: Quad,
  color: [number, number, number],
) {
  const pts = quad.map((point) => ({ x: point.x * (width - 1), y: point.y * (height - 1) }));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!inside(x, y, pts)) continue;
      const i = (y * width + x) * 4;
      data[i] = color[0];
      data[i + 1] = color[1];
      data[i + 2] = color[2];
    }
  }
}

function inside(x: number, y: number, pts: { x: number; y: number }[]) {
  let sign = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    const cross = (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x);
    if (Math.abs(cross) < 1e-6) continue;
    const next = Math.sign(cross);
    if (sign === 0) sign = next;
    else if (next !== sign) return false;
  }
  return true;
}

function maxCornerError(actual: Quad, expected: Quad) {
  let max = 0;
  for (let i = 0; i < 4; i++) {
    max = Math.max(max, Math.abs(actual[i].x - expected[i].x), Math.abs(actual[i].y - expected[i].y));
  }
  return max;
}
