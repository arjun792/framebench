import { describe, expect, it } from 'vitest';
import { SAMPLE_OPENING, SAMPLE_OUTER } from './presets';
import {
  classifyAndExtract,
  finishMouldingStrip,
  innerEdgeAtBottom,
  isolateMoulding,
  plainBackdropBox,
  removeSampleBackground,
  stretchesAsTexture,
} from './sampleFrame';
import type { MouldingStrip } from './sampleFrame';
import type { Quad } from './types';

describe('frame sample', () => {
  it('fits a picture into a whole frame instead of treating the opening as moulding', () => {
    const opening: Quad = [
      { x: 0.3, y: 0.28 },
      { x: 0.72, y: 0.28 },
      { x: 0.72, y: 0.74 },
      { x: 0.3, y: 0.74 },
    ];
    const outer: Quad = [
      { x: 0.1, y: 0.08 },
      { x: 0.9, y: 0.08 },
      { x: 0.9, y: 0.92 },
      { x: 0.1, y: 0.92 },
    ];
    const image = paintScene(220, 160, outer, opening);
    const result = classifyAndExtract(image.data, image.width, image.height);
    expect(result.mode).toBe('opening');
    expect(maxCornerError(result.quad ?? opening, opening)).toBeLessThan(0.08);
  });

  it('keeps a tilted whole frame as an opening', () => {
    const image = paintScene(280, 200, SAMPLE_OUTER, SAMPLE_OPENING);
    const result = classifyAndExtract(image.data, image.width, image.height);
    expect(result.mode).toBe('opening');
    expect(maxCornerError(result.quad ?? SAMPLE_OPENING, SAMPLE_OPENING)).toBeLessThan(0.1);
  });

  it('takes the moulding from a generated frame and leaves the gray backdrop out', () => {
    const outer: Quad = [
      { x: 0.12, y: 0.1 },
      { x: 0.88, y: 0.1 },
      { x: 0.88, y: 0.9 },
      { x: 0.12, y: 0.9 },
    ];
    const opening: Quad = [
      { x: 0.28, y: 0.26 },
      { x: 0.72, y: 0.26 },
      { x: 0.72, y: 0.74 },
      { x: 0.28, y: 0.74 },
    ];
    const image = paintScene(220, 160, outer, opening);
    for (let y = 14; y < 40; y++) {
      for (let x = 96; x < 124; x++) {
        const i = (y * image.width + x) * 4;
        image.data[i] = 190;
        image.data[i + 1] = 186;
        image.data[i + 2] = 178;
      }
    }
    const result = classifyAndExtract(image.data, image.width, image.height);
    expect(result.mode === 'opening' || result.mode === 'corner').toBe(true);
    expect(result.strip).not.toBeNull();
    const tone = mean(result.strip as MouldingStrip);
    expect(Math.abs(tone.r - tone.g) + Math.abs(tone.g - tone.b)).toBeGreaterThan(18);
    expect((tone.r + tone.g + tone.b) / 3).toBeLessThan(150);
  });

  it('crops a plain backdrop and keeps the frame', () => {
    const width = 120;
    const height = 90;
    const image = flat(width, height, 236, 236, 236);
    fillRect(image.data, width, 18, 14, 102, 76, [92, 36, 28]);
    fillRect(image.data, width, 34, 28, 86, 62, [236, 230, 220]);
    const box = plainBackdropBox(image.data, width, height);
    expect(box).not.toBeNull();
    expect(box?.minX).toBeGreaterThan(8);
    expect(box?.minY).toBeGreaterThan(6);
    expect(box?.maxX).toBeLessThan(112);
    expect(box?.maxY).toBeLessThan(84);
    const full = flat(40, 30, 90, 40, 28);
    expect(plainBackdropBox(full.data, 40, 30)).toBeNull();
  });

  it('removes the backdrop from a moulding sample and keeps the moulding', () => {
    const width = 80;
    const height = 60;
    const image = flat(width, height, 214, 210, 202);
    fillRect(image.data, width, 10, 18, 70, 44, [122, 36, 28]);
    const cut = removeSampleBackground(image.data, width, height);
    expect(cut.width).toBeLessThan(width);
    expect(cut.height).toBeLessThan(height);
    let clear = 0;
    let wood = 0;
    for (let i = 0; i < cut.width * cut.height; i++) {
      const alpha = cut.data[i * 4 + 3];
      if (alpha < 16) clear += 1;
      else if (cut.data[i * 4] > 90 && cut.data[i * 4 + 2] < 80) wood += 1;
    }
    expect(clear).toBe(0);
    expect(wood).toBe(cut.width * cut.height);
    const solid = flat(40, 24, 122, 36, 28);
    const kept = removeSampleBackground(solid.data, 40, 24);
    expect(kept.width).toBe(40);
    expect(kept.height).toBe(24);
    expect(kept.data[3]).toBe(255);
  });

  it('keeps the brighter fillet at the bottom of a moulding length', () => {
    const width = 40;
    const height = 20;
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        const gold = y < 4;
        data[i] = gold ? 210 : 90;
        data[i + 1] = gold ? 170 : 36;
        data[i + 2] = gold ? 70 : 28;
        data[i + 3] = 255;
      }
    }
    expect(innerEdgeAtBottom(data, width, height)).toBe(false);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        const gold = y >= height - 4;
        data[i] = gold ? 210 : 90;
        data[i + 1] = gold ? 170 : 36;
        data[i + 2] = gold ? 70 : 28;
      }
    }
    expect(innerEdgeAtBottom(data, width, height)).toBe(true);
  });

  it('wraps a corner sample and puts the gold fillet on the inner edge', () => {
    const image = paintCorner(240, 180);
    const result = classifyAndExtract(image.data, image.width, image.height);
    expect(result.mode).toBe('corner');
    expect(result.arms).toBeGreaterThanOrEqual(1);
    expect(result.strip).not.toBeNull();
    const strip = result.strip as MouldingStrip;
    const tone = mean(strip);
    expect(tone.r).toBeGreaterThan(tone.g + 15);
    expect(tone.r).toBeGreaterThan(80);
    const top = goldBand(strip, 0, Math.floor(strip.height * 0.2));
    const bottom = goldBand(strip, Math.ceil(strip.height * 0.8), strip.height);
    expect(bottom).toBeGreaterThan(top + 15);
    expect(result.colors?.face.startsWith('#')).toBe(true);
  });

  it('wraps a V-shaped corner sample the way a shop photographs moulding', () => {
    const image = paintChevron(240, 200);
    const result = classifyAndExtract(image.data, image.width, image.height);
    expect(result.mode).toBe('corner');
    expect(result.arms).toBe(2);
    expect(result.strip).not.toBeNull();
    const strip = result.strip as MouldingStrip;
    const tone = mean(strip);
    expect(tone.r).toBeGreaterThan(tone.b + 20);
    const top = goldBand(strip, 0, Math.floor(strip.height * 0.22));
    const bottom = goldBand(strip, Math.ceil(strip.height * 0.78), strip.height);
    expect(bottom).toBeGreaterThan(top + 12);
  });

  it('wraps a diagonal corner instead of inventing an opening', () => {
    const image = paintDiagonal(200, 200);
    const result = classifyAndExtract(image.data, image.width, image.height);
    expect(result.mode).toBe('corner');
    expect(result.strip).not.toBeNull();
    const tone = mean(result.strip as MouldingStrip);
    expect(tone.r).toBeGreaterThan(80);
    expect(Math.abs(tone.r - tone.g)).toBeGreaterThan(20);
  });

  it('cuts the wall off the ends so the corner is moulding, not a patch of wall', () => {
    const width = 90;
    const height = 24;
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        const wall = x < 16 || x > 74;
        data[i] = wall ? 214 : y > 16 ? 198 : 124;
        data[i + 1] = wall ? 210 : y > 16 ? 152 : 30;
        data[i + 2] = wall ? 202 : y > 16 ? 64 : 38;
        data[i + 3] = 255;
      }
    }
    const finished = finishMouldingStrip({ width, height, data });
    expect(finished.width).toBeLessThan(width);
    expect(finished.width).toBeGreaterThan(40);
    for (let x = 0; x < finished.width; x++) {
      const tone = columnMean(finished, x);
      expect(tone.g).toBeLessThan(120);
      expect(tone.r).toBeGreaterThan(tone.b + 15);
    }
    const bottom = goldBand(finished, Math.ceil(finished.height * 0.75), finished.height);
    const top = goldBand(finished, 0, Math.floor(finished.height * 0.25));
    expect(bottom).toBeGreaterThan(top + 12);
  });

  it('keeps a pale moulding face instead of treating it as the wall', () => {
    const width = 48;
    const height = 20;
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        const gold = y >= height - 4;
        data[i] = gold ? 210 : 196;
        data[i + 1] = gold ? 158 : 200;
        data[i + 2] = gold ? 64 : 206;
        data[i + 3] = 255;
      }
    }
    const finished = finishMouldingStrip({ width, height, data });
    let blue = 0;
    for (let x = 0; x < finished.width; x++) blue += finished.data[(6 * finished.width + x) * 4 + 2];
    expect(blue / finished.width).toBeGreaterThan(150);
  });

  it('frames a moulding whose backdrop was already erased', () => {
    const image = paintChevron(240, 200);
    for (let i = 0; i < image.width * image.height; i++) {
      const offset = i * 4;
      const wall = image.data[offset] > 180 && image.data[offset + 2] > 160;
      if (wall) image.data[offset + 3] = 0;
    }
    const result = classifyAndExtract(image.data, image.width, image.height);
    expect(result.mode).toBe('corner');
    expect(result.strip).not.toBeNull();
    const tone = mean(result.strip as MouldingStrip);
    expect(tone.r).toBeGreaterThan(tone.b + 20);
    expect((tone.r + tone.g + tone.b) / 3).toBeLessThan(180);
  });

  it('keeps a moulding length when the sample fills the photo', () => {
    const width = 180;
    const height = 90;
    const image = flat(width, height, 232, 228, 220);
    fillRect(image.data, width, 2, 6, width - 2, height - 6, [122, 74, 46]);
    fillRect(image.data, width, 2, height - 16, width - 2, height - 6, [198, 156, 64]);
    const result = classifyAndExtract(image.data, width, height);
    expect(result.mode).toBe('corner');
    expect(result.strip).not.toBeNull();
  });

  it('drops a magenta backdrop and keeps the moulding', () => {
    const width = 40;
    const height = 30;
    const image = flat(width, height, 255, 0, 255);
    fillRect(image.data, width, 8, 6, 32, 24, [190, 186, 180]);
    fillRect(image.data, width, 8, 20, 32, 24, [200, 150, 50]);
    const cut = isolateMoulding(image.data, width, height);
    expect(cut).not.toBeNull();
    const kept = cut as { width: number; height: number; data: Uint8ClampedArray };
    expect(kept.width).toBeLessThan(width);
    let magenta = 0;
    let wood = 0;
    for (let i = 0; i < kept.width * kept.height; i++) {
      const offset = i * 4;
      if (kept.data[offset + 3] < 16) continue;
      wood += 1;
      if (kept.data[offset + 1] < 40 && kept.data[offset] > 200) magenta += 1;
    }
    expect(wood).toBeGreaterThan(20);
    expect(magenta).toBe(0);
  });

  it('drops a flat white backdrop from a returned frame photo', () => {
    const width = 48;
    const height = 36;
    const image = flat(width, height, 248, 248, 248);
    fillRect(image.data, width, 10, 8, 38, 28, [120, 72, 48]);
    const cut = isolateMoulding(image.data, width, height);
    expect(cut).not.toBeNull();
    const kept = cut as { width: number; height: number; data: Uint8ClampedArray };
    expect(kept.width).toBeLessThan(width);
    expect(kept.height).toBeLessThan(height);
  });

  it('does not invent a cutout when the backdrop is still there', () => {
    const image = flat(20, 16, 214, 210, 202);
    expect(isolateMoulding(image.data, image.width, image.height)).toBeNull();
    expect(stretchesAsTexture(860, 1110)).toBe(false);
    expect(stretchesAsTexture(80, 60)).toBe(true);
  });

  it('uses a full-bleed close-up as moulding texture', () => {
    const image = flat(80, 60, 140, 36, 28);
    const result = classifyAndExtract(image.data, image.width, image.height);
    expect(result.mode).toBe('texture');
  });

  it('does not invent a frame from a blank wall', () => {
    const image = flat(80, 60, 188, 184, 176);
    const result = classifyAndExtract(image.data, image.width, image.height);
    expect(result.mode).toBe('unreadable');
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
  return { data, width, height };
}

function paintScene(width: number, height: number, outer: Quad, opening: Quad) {
  const image = flat(width, height, 190, 186, 178);
  fillQuad(image.data, width, height, outer, [70, 42, 28]);
  fillQuad(image.data, width, height, opening, [236, 230, 220]);
  return image;
}

function paintCorner(width: number, height: number) {
  const image = flat(width, height, 214, 210, 202);
  fillRect(image.data, width, 24, 108, 200, 156, [122, 28, 40]);
  fillRect(image.data, width, 24, 108, 200, 118, [198, 156, 64]);
  fillRect(image.data, width, 24, 28, 72, 156, [122, 28, 40]);
  fillRect(image.data, width, 62, 28, 72, 156, [198, 156, 64]);
  return image;
}

function paintChevron(width: number, height: number) {
  const image = flat(width, height, 214, 210, 202);
  fillArm(image.data, width, height, 118, 168, -2.4, 150, 34, [128, 24, 36], [204, 160, 62]);
  fillArm(image.data, width, height, 118, 168, -0.75, 150, 34, [128, 24, 36], [204, 160, 62]);
  return image;
}

function paintDiagonal(width: number, height: number) {
  const image = flat(width, height, 206, 202, 194);
  fillArm(image.data, width, height, 36, 150, -0.7, 150, 36, [150, 32, 36], [210, 168, 70]);
  fillArm(image.data, width, height, 36, 150, -2.2, 130, 36, [150, 32, 36], [210, 168, 70]);
  return image;
}

function fillRect(
  data: Uint8ClampedArray,
  width: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  color: [number, number, number],
) {
  const height = data.length / 4 / width;
  const left = Math.max(0, x0);
  const right = Math.min(width, x1);
  const top = Math.max(0, y0);
  const bottom = Math.min(height, y1);
  for (let y = top; y < bottom; y++) {
    for (let x = left; x < right; x++) {
      const i = (y * width + x) * 4;
      data[i] = color[0];
      data[i + 1] = color[1];
      data[i + 2] = color[2];
    }
  }
}

function fillArm(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  x0: number,
  y0: number,
  angle: number,
  length: number,
  thick: number,
  body: [number, number, number],
  gold: [number, number, number],
) {
  const dx = Math.cos(angle);
  const dy = Math.sin(angle);
  const px = -dy;
  const py = dx;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const ox = x - x0;
      const oy = y - y0;
      const u = ox * dx + oy * dy;
      const v = ox * px + oy * py;
      if (u < 0 || u > length || Math.abs(v) > thick / 2) continue;
      const color = v > thick / 2 - 7 ? gold : body;
      const i = (y * width + x) * 4;
      data[i] = color[0];
      data[i + 1] = color[1];
      data[i + 2] = color[2];
    }
  }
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

function mean(strip: MouldingStrip) {
  let r = 0;
  let g = 0;
  let b = 0;
  const count = strip.width * strip.height;
  for (let i = 0; i < count; i++) {
    r += strip.data[i * 4];
    g += strip.data[i * 4 + 1];
    b += strip.data[i * 4 + 2];
  }
  return { r: r / count, g: g / count, b: b / count };
}

function columnMean(strip: MouldingStrip, x: number) {
  let r = 0;
  let g = 0;
  let b = 0;
  for (let y = 0; y < strip.height; y++) {
    const i = (y * strip.width + x) * 4;
    r += strip.data[i];
    g += strip.data[i + 1];
    b += strip.data[i + 2];
  }
  return { r: r / strip.height, g: g / strip.height, b: b / strip.height };
}

function goldBand(strip: MouldingStrip, y0: number, y1: number) {
  let total = 0;
  let count = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = 0; x < strip.width; x++) {
      const i = (y * strip.width + x) * 4;
      total += strip.data[i] + strip.data[i + 1] - 2 * strip.data[i + 2];
      count += 1;
    }
  }
  return total / Math.max(1, count);
}
