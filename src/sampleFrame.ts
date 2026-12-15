import type { Quad } from './types';
import { detectFrameOpening } from './vision';

export type FrameColors = {
  face: string;
  edge: string;
  highlight: string;
  sight: string;
};

export type MouldingStrip = {
  width: number;
  height: number;
  data: Uint8ClampedArray;
};

/**
 * A frame sample is one of three things:
 * - opening: a whole frame with a real hole, so the picture is fitted inside
 * - corner: moulding on a wall, so a strip of that moulding is wrapped around the picture
 * - texture: a close-up of the moulding with no wall left to separate
 * The gold or brighter fillet is placed at the bottom of a strip, which is the
 * inner edge when the strip is painted as a frame.
 */
export type FrameClassification = {
  mode: 'opening' | 'corner' | 'texture' | 'unreadable';
  quad: Quad | null;
  confidence: number;
  strip: MouldingStrip | null;
  colors: FrameColors | null;
  arms: number;
};

type RGB = { r: number; g: number; b: number };

export function classifyAndExtract(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
): FrameClassification {
  const empty: FrameClassification = {
    mode: 'unreadable',
    quad: null,
    confidence: 0,
    strip: null,
    colors: null,
    arms: 0,
  };
  if (width < 16 || height < 16 || pixels.length < width * height * 4) return empty;

  const cleared = transparentFraction(pixels, width, height) > 0.08;
  const bg = cleared ? { color: { r: 236, g: 236, b: 236 }, count: 1 } : estimateBackground(pixels, width, height);
  if (!bg) {
    const flat = flatness(pixels, width, height);
    if (flat.std < 14 && flat.saturation < 0.16) return empty;
    return { ...empty, mode: 'texture' };
  }

  let mask = cleared ? opaqueMask(pixels, width, height) : buildMask(pixels, width, height, bg.color, 48);
  let ratio = coverage(mask);
  if (!cleared && ratio < 0.05) {
    mask = buildMask(pixels, width, height, bg.color, 30);
    ratio = coverage(mask);
  }
  if (!cleared && ratio > 0.8) {
    mask = buildMask(pixels, width, height, bg.color, 72);
    ratio = coverage(mask);
  }
  mask = closeMask(openMask(mask, width, height), width, height);
  ratio = coverage(mask);
  if (ratio < 0.035) return empty;
  const colors = colorsFromMask(pixels, mask, width, height);

  const hole = largestHole(mask, width, height);
  const holeOk =
    hole !== null &&
    hole.count > width * height * 0.06 &&
    hole.maxX - hole.minX > width * 0.12 &&
    hole.maxY - hole.minY > height * 0.12;

  const detected = detectFrameOpening(pixels, width, height);
  const detectedOk = surroundedByFrame(mask, pixels, width, height, detected.quad);
  const unwrapped = unwrapMoulding(pixels, width, height, mask, bg.color);

  if (holeOk || detectedOk) {
    const quad = detectedOk ? detected.quad : holeQuad(hole!, width, height);
    const confidence = detectedOk ? detected.confidence : 0.62;
    return {
      mode: 'opening',
      quad,
      confidence,
      strip: unwrapped.strip,
      colors,
      arms: 0,
    };
  }

  if (unwrapped.strip || cleared || ratio <= 0.86) {
    return {
      mode: 'corner',
      quad: detected.quad,
      confidence: detected.confidence,
      strip: unwrapped.strip,
      colors,
      arms: unwrapped.arms,
    };
  }
  return { ...empty, mode: 'texture', colors };
}

/** A portrait corner must not be stretched along the frame. A wide close-up may. */
export function stretchesAsTexture(width: number, height: number): boolean {
  return width > height;
}

/**
 * Turns a Gemini cutout into moulding on a transparent background.
 * Magenta (#FF00FF) is the backdrop the model is asked to use.
 * A result that is already transparent is cropped and kept.
 * Returns null when the backdrop is still there.
 */
export function isolateMoulding(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
): { width: number; height: number; data: Uint8ClampedArray } | null {
  if (width < 2 || height < 2 || pixels.length < width * height * 4) return null;
  if (subjectLooksCutOut(pixels, width, height)) return cropVisible(pixels, width, height);
  const keyed = keyMagenta(pixels, width, height);
  if (keyed && subjectLooksCutOut(keyed, width, height)) return cropVisible(keyed, width, height);
  const flooded = removeSampleBackground(pixels, width, height);
  const opened =
    subjectLooksCutOut(flooded.data, flooded.width, flooded.height) ||
    flooded.width < width - 1 ||
    flooded.height < height - 1;
  return opened ? flooded : null;
}

function subjectLooksCutOut(pixels: Uint8ClampedArray, width: number, height: number): boolean {
  const clear = transparentFraction(pixels, width, height);
  return clear > 0.05 && clear < 0.96;
}

function keyMagenta(pixels: Uint8ClampedArray, width: number, height: number): Uint8ClampedArray | null {
  const out = new Uint8ClampedArray(pixels);
  let removed = 0;
  const count = width * height;
  for (let i = 0; i < count; i++) {
    const offset = i * 4;
    if (out[offset + 3] < 16) {
      removed += 1;
      continue;
    }
    if (!isMagenta(out[offset], out[offset + 1], out[offset + 2])) continue;
    out[offset + 3] = 0;
    removed += 1;
  }
  if (removed < count * 0.04) return null;
  return out;
}

function isMagenta(r: number, g: number, b: number): boolean {
  return g < 120 && r > 140 && b > 140 && Math.abs(r - b) < 90 && r + b - 2 * g > 160;
}

function transparentFraction(pixels: Uint8ClampedArray, width: number, height: number): number {
  let clear = 0;
  const count = width * height;
  for (let i = 0; i < count; i++) if (pixels[i * 4 + 3] < 16) clear += 1;
  return clear / Math.max(1, count);
}

function opaqueMask(pixels: Uint8ClampedArray, width: number, height: number): Uint8Array {
  const mask = new Uint8Array(width * height);
  for (let i = 0; i < mask.length; i++) if (pixels[i * 4 + 3] >= 16) mask[i] = 1;
  return mask;
}

function coverage(mask: Uint8Array): number {
  let count = 0;
  for (let i = 0; i < mask.length; i++) if (mask[i]) count += 1;
  return count / Math.max(1, mask.length);
}

function estimateBackground(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
): { color: RGB; count: number } | null {
  const band = Math.max(4, Math.round(Math.min(width, height) * 0.08));
  const border = collectWall(pixels, width, height, (x, y) => {
    return x < band || y < band || x >= width - band || y >= height - band;
  });
  if (border.count >= 40) return border;
  const grid = collectWall(pixels, width, height, (x, y) => x % 3 === 0 && y % 3 === 0);
  if (grid.count >= 80) return grid;
  return null;
}

function collectWall(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  keep: (x: number, y: number) => boolean,
): { color: RGB; count: number } {
  const rs: number[] = [];
  const gs: number[] = [];
  const bs: number[] = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!keep(x, y)) continue;
      const i = (y * width + x) * 4;
      if (pixels[i + 3] < 16) {
        rs.push(236);
        gs.push(236);
        bs.push(236);
        continue;
      }
      const r = pixels[i];
      const g = pixels[i + 1];
      const b = pixels[i + 2];
      if (luma(r, g, b) < 128 || saturation(r, g, b) > 0.22) continue;
      rs.push(r);
      gs.push(g);
      bs.push(b);
    }
  }
  if (rs.length === 0) return { color: { r: 0, g: 0, b: 0 }, count: 0 };
  return {
    color: { r: median(rs), g: median(gs), b: median(bs) },
    count: rs.length,
  };
}

function buildMask(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  bg: RGB,
  threshold: number,
): Uint8Array {
  const mask = new Uint8Array(width * height);
  const bgL = luma(bg.r, bg.g, bg.b);
  const bgS = saturation(bg.r, bg.g, bg.b);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      if (pixels[i + 3] < 16) continue;
      const r = pixels[i];
      const g = pixels[i + 1];
      const b = pixels[i + 2];
      const distance = Math.hypot(r - bg.r, g - bg.g, b - bg.b);
      const sat = saturation(r, g, b);
      const light = luma(r, g, b);
      const frame =
        distance > threshold && (sat > Math.max(0.2, bgS + 0.08) || light < bgL - 36);
      if (frame) mask[y * width + x] = 1;
    }
  }
  return mask;
}

function openMask(mask: Uint8Array, width: number, height: number): Uint8Array {
  return dilate(erode(mask, width, height), width, height);
}

function closeMask(mask: Uint8Array, width: number, height: number): Uint8Array {
  return erode(dilate(mask, width, height), width, height);
}

function erode(mask: Uint8Array, width: number, height: number): Uint8Array {
  const out = new Uint8Array(mask.length);
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      if (!mask[i]) continue;
      let keep = true;
      for (let dy = -1; dy <= 1 && keep; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (!mask[i + dy * width + dx]) {
            keep = false;
            break;
          }
        }
      }
      if (keep) out[i] = 1;
    }
  }
  return out;
}

function dilate(mask: Uint8Array, width: number, height: number): Uint8Array {
  const out = mask.slice();
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!mask[y * width + x]) continue;
      for (let dy = -1; dy <= 1; dy++) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          if (nx < 0 || nx >= width) continue;
          out[ny * width + nx] = 1;
        }
      }
    }
  }
  return out;
}

type Hole = { count: number; minX: number; minY: number; maxX: number; maxY: number };

function largestHole(mask: Uint8Array, width: number, height: number): Hole | null {
  const seen = new Uint8Array(mask.length);
  const stack: number[] = [];
  const flood = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const i = y * width + x;
    if (seen[i] || mask[i]) return;
    seen[i] = 1;
    stack.push(i);
  };
  for (let x = 0; x < width; x++) {
    flood(x, 0);
    flood(x, height - 1);
  }
  for (let y = 0; y < height; y++) {
    flood(0, y);
    flood(width - 1, y);
  }
  while (stack.length > 0) {
    const i = stack.pop() as number;
    const x = i % width;
    const y = (i - x) / width;
    flood(x - 1, y);
    flood(x + 1, y);
    flood(x, y - 1);
    flood(x, y + 1);
  }

  let best: Hole | null = null;
  for (let start = 0; start < mask.length; start++) {
    if (mask[start] || seen[start]) continue;
    let count = 0;
    let minX = width;
    let minY = height;
    let maxX = 0;
    let maxY = 0;
    seen[start] = 1;
    stack.push(start);
    while (stack.length > 0) {
      const i = stack.pop() as number;
      const x = i % width;
      const y = (i - x) / width;
      count += 1;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
      if (x > 0 && !mask[i - 1] && !seen[i - 1]) {
        seen[i - 1] = 1;
        stack.push(i - 1);
      }
      if (x + 1 < width && !mask[i + 1] && !seen[i + 1]) {
        seen[i + 1] = 1;
        stack.push(i + 1);
      }
      if (y > 0 && !mask[i - width] && !seen[i - width]) {
        seen[i - width] = 1;
        stack.push(i - width);
      }
      if (y + 1 < height && !mask[i + width] && !seen[i + width]) {
        seen[i + width] = 1;
        stack.push(i + width);
      }
    }
    if (!best || count > best.count) best = { count, minX, minY, maxX, maxY };
  }
  return best;
}

function holeQuad(hole: Hole, width: number, height: number): Quad {
  const x0 = hole.minX / Math.max(1, width - 1);
  const y0 = hole.minY / Math.max(1, height - 1);
  const x1 = hole.maxX / Math.max(1, width - 1);
  const y1 = hole.maxY / Math.max(1, height - 1);
  return [
    { x: x0, y: y0 },
    { x: x1, y: y0 },
    { x: x1, y: y1 },
    { x: x0, y: y1 },
  ];
}

function surroundedByFrame(
  mask: Uint8Array,
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  quad: Quad,
): boolean {
  const pts = quad.map((point) => ({ x: point.x * (width - 1), y: point.y * (height - 1) }));
  const area = polygonArea(pts);
  if (area < width * height * 0.05 || area > width * height * 0.84) return false;
  const cx = (pts[0].x + pts[1].x + pts[2].x + pts[3].x) / 4;
  const cy = (pts[0].y + pts[1].y + pts[2].y + pts[3].y) / 4;
  const reach = Math.max(3, Math.round(Math.min(width, height) * 0.018));
  const distances = [reach, reach * 2, reach * 3];

  let inR = 0;
  let inG = 0;
  let inB = 0;
  let inL = 0;
  let inL2 = 0;
  let inN = 0;
  for (let gy = 0; gy < 8; gy++) {
    for (let gx = 0; gx < 8; gx++) {
      const point = quadPoint(pts, (gx + 0.5) / 8, (gy + 0.5) / 8);
      const color = sampleNearest(pixels, width, height, point.x, point.y);
      if (!color) continue;
      inR += color[0];
      inG += color[1];
      inB += color[2];
      const light = luma(color[0], color[1], color[2]);
      inL += light;
      inL2 += light * light;
      inN += 1;
    }
  }
  if (inN < 16) return false;
  const std = Math.sqrt(Math.max(0, inL2 / inN - (inL / inN) ** 2));
  if (std > 42) return false;

  let outR = 0;
  let outG = 0;
  let outB = 0;
  let outN = 0;
  for (let edge = 0; edge < 4; edge++) {
    const a = pts[edge];
    const b = pts[(edge + 1) % 4];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    let nx = -dy / len;
    let ny = dx / len;
    const midX = (a.x + b.x) / 2;
    const midY = (a.y + b.y) / 2;
    if ((midX - cx) * nx + (midY - cy) * ny < 0) {
      nx = -nx;
      ny = -ny;
    }
    let hits = 0;
    let samples = 0;
    for (let step = 1; step <= 8; step++) {
      const px = a.x + (dx * step) / 9;
      const py = a.y + (dy * step) / 9;
      for (const dist of distances) {
        const x = Math.round(px + nx * dist);
        const y = Math.round(py + ny * dist);
        if (x < 1 || y < 1 || x >= width - 1 || y >= height - 1) continue;
        samples += 1;
        if (!mask[y * width + x]) continue;
        hits += 1;
        const i = (y * width + x) * 4;
        outR += pixels[i];
        outG += pixels[i + 1];
        outB += pixels[i + 2];
        outN += 1;
      }
    }
    if (samples < 6 || hits / samples < 0.55) return false;
  }
  if (outN < 8) return false;
  const contrast = Math.hypot(inR / inN - outR / outN, inG / inN - outG / outN, inB / inN - outB / outN);
  return contrast > 28;
}

type Ridge = { x: number; y: number; dist: number; angle: number };

function unwrapMoulding(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  mask: Uint8Array,
  bg: RGB,
): { strip: MouldingStrip | null; arms: number } {
  const dist = distanceToBackground(mask, width, height);
  const ridge = ridgePoints(dist, width, height);
  if (ridge.length < 12) return { strip: null, arms: 0 };
  const lines = clusterLines(ridge);
  const arms = lines.length;
  const primary = lines[0];
  if (!primary || primary.points.length < 8) return { strip: null, arms };
  const strip = sampleStrip(pixels, width, height, primary, lines[1] ?? null, bg);
  return { strip, arms };
}

function distanceToBackground(mask: Uint8Array, width: number, height: number): Float32Array {
  const dist = new Float32Array(mask.length);
  const inf = 1e6;
  for (let i = 0; i < mask.length; i++) dist[i] = mask[i] ? inf : 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (dist[i] === 0) continue;
      let next = dist[i];
      if (x > 0) next = Math.min(next, dist[i - 1] + 1);
      if (y > 0) next = Math.min(next, dist[i - width] + 1);
      if (x > 0 && y > 0) next = Math.min(next, dist[i - width - 1] + 1.414);
      if (x + 1 < width && y > 0) next = Math.min(next, dist[i - width + 1] + 1.414);
      dist[i] = next;
    }
  }
  for (let y = height - 1; y >= 0; y--) {
    for (let x = width - 1; x >= 0; x--) {
      const i = y * width + x;
      if (dist[i] === 0) continue;
      let next = dist[i];
      if (x + 1 < width) next = Math.min(next, dist[i + 1] + 1);
      if (y + 1 < height) next = Math.min(next, dist[i + width] + 1);
      if (x + 1 < width && y + 1 < height) next = Math.min(next, dist[i + width + 1] + 1.414);
      if (x > 0 && y + 1 < height) next = Math.min(next, dist[i + width - 1] + 1.414);
      dist[i] = next;
    }
  }
  return dist;
}

function ridgePoints(dist: Float32Array, width: number, height: number): Ridge[] {
  const raw: { x: number; y: number; dist: number }[] = [];
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      const here = dist[i];
      if (here < 2.5 || here > 1e5) continue;
      let maxN = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          maxN = Math.max(maxN, dist[i + dy * width + dx]);
        }
      }
      if (here + 0.2 >= maxN) raw.push({ x, y, dist: here });
    }
  }
  const stride = raw.length > 2500 ? Math.ceil(raw.length / 2500) : 1;
  const points = stride === 1 ? raw : raw.filter((_, index) => index % stride === 0);
  const cell = 8;
  const buckets = new Map<string, number[]>();
  for (let i = 0; i < points.length; i++) {
    const key = `${points[i].x >> 3},${points[i].y >> 3}`;
    const list = buckets.get(key);
    if (list) list.push(i);
    else buckets.set(key, [i]);
  }
  const ridge: Ridge[] = [];
  for (let i = 0; i < points.length; i++) {
    const point = points[i];
    const near: { x: number; y: number }[] = [];
    const cx = point.x >> 3;
    const cy = point.y >> 3;
    for (let oy = -1; oy <= 1; oy++) {
      for (let ox = -1; ox <= 1; ox++) {
        const list = buckets.get(`${cx + ox},${cy + oy}`);
        if (!list) continue;
        for (const index of list) {
          const other = points[index];
          if ((other.x - point.x) ** 2 + (other.y - point.y) ** 2 <= cell * cell) near.push(other);
        }
      }
    }
    const angle = near.length >= 5 ? axisAngle(near) : null;
    if (angle === null) continue;
    ridge.push({ x: point.x, y: point.y, dist: point.dist, angle });
  }
  return ridge;
}

type LineFit = {
  points: Ridge[];
  originX: number;
  originY: number;
  dirX: number;
  dirY: number;
};

function clusterLines(ridge: Ridge[]): LineFit[] {
  const bins = 12;
  const hist = new Float64Array(bins);
  for (const point of ridge) hist[angleBin(point.angle)] += 1;
  let first = 0;
  for (let i = 1; i < bins; i++) if (hist[i] > hist[first]) first = i;
  let second = -1;
  for (let i = 0; i < bins; i++) {
    if (binDistance(i, first) < 3) continue;
    if (second < 0 || hist[i] > hist[second]) second = i;
  }
  if (second >= 0 && hist[second] < hist[first] * 0.22) second = -1;
  const peaks = second >= 0 ? [first, second] : [first];
  return peaks
    .map((bin) => fitLine(ridge.filter((point) => binDistance(angleBin(point.angle), bin) <= 1)))
    .filter((line): line is LineFit => line !== null)
    .sort((a, b) => b.points.length - a.points.length);
}

function fitLine(points: Ridge[]): LineFit | null {
  if (points.length < 8) return null;
  let originX = 0;
  let originY = 0;
  for (const point of points) {
    originX += point.x;
    originY += point.y;
  }
  originX /= points.length;
  originY /= points.length;
  const angle = axisAngle(points);
  if (angle === null) return null;
  return {
    points,
    originX,
    originY,
    dirX: Math.cos(angle),
    dirY: Math.sin(angle),
  };
}

function sampleStrip(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  line: LineFit,
  other: LineFit | null,
  bg: RGB,
): MouldingStrip | null {
  const projections: { t: number; dist: number }[] = [];
  for (const point of line.points) {
    projections.push({
      t: (point.x - line.originX) * line.dirX + (point.y - line.originY) * line.dirY,
      dist: point.dist,
    });
  }
  let t0 = Infinity;
  let t1 = -Infinity;
  for (const point of projections) {
    if (point.t < t0) t0 = point.t;
    if (point.t > t1) t1 = point.t;
  }
  const span = t1 - t0;
  if (span < 16) return null;
  let trimStart = 0.05;
  let trimEnd = 0.05;
  if (other) {
    const start = lineDistance(line.originX + line.dirX * t0, line.originY + line.dirY * t0, other);
    const end = lineDistance(line.originX + line.dirX * t1, line.originY + line.dirY * t1, other);
    if (start < end) trimStart = 0.16;
    else trimEnd = 0.16;
  }
  const from = t0 + span * trimStart;
  const to = t1 - span * trimEnd;
  if (to - from < 12) return null;
  const kept = projections.filter((point) => point.t >= from && point.t <= to).map((point) => point.dist);
  const half = clamp(median(kept.length > 0 ? kept : projections.map((point) => point.dist)) * 1.25, 4, Math.min(width, height) * 0.28);
  const columns = clamp(Math.round(to - from), 48, 640);
  const rows = 56;
  const data = new Uint8ClampedArray(columns * rows * 4);
  const acrossX = -line.dirY;
  const acrossY = line.dirX;
  for (let col = 0; col < columns; col++) {
    const t = from + ((col + 0.5) / columns) * (to - from);
    const cx = line.originX + line.dirX * t;
    const cy = line.originY + line.dirY * t;
    for (let row = 0; row < rows; row++) {
      const offset = (row / (rows - 1) - 0.5) * half * 2;
      const color = sampleBilinear(pixels, width, height, cx + acrossX * offset, cy + acrossY * offset) ?? [bg.r, bg.g, bg.b];
      const i = (row * columns + col) * 4;
      data[i] = color[0];
      data[i + 1] = color[1];
      data[i + 2] = color[2];
      data[i + 3] = 255;
    }
  }
  const rowDist = (row: number) => {
    let total = 0;
    for (let col = 0; col < columns; col++) {
      const i = (row * columns + col) * 4;
      total += Math.hypot(data[i] - bg.r, data[i + 1] - bg.g, data[i + 2] - bg.b);
    }
    return total / columns;
  };
  let top = 0;
  let bottom = rows - 1;
  while (top < bottom && rowDist(top) < 26) top += 1;
  while (bottom > top && rowDist(bottom) < 26) bottom -= 1;
  if (bottom - top < 8) return null;
  const cropped = cropRows(data, columns, top, bottom);
  let mean = 0;
  for (let row = 0; row < cropped.height; row++) mean += rowDist(top + row);
  mean /= cropped.height;
  if (mean < 30) return null;
  const band = Math.max(1, Math.round(cropped.height * 0.18));
  const topGold = goldScore(cropped, 0, band);
  const bottomGold = goldScore(cropped, cropped.height - band, cropped.height);
  const oriented = topGold > bottomGold + 12 ? flipVertical(cropped) : cropped;
  return finishMouldingStrip(oriented);
}

/**
 * Drop the wall a corner photo leaves on the moulding, fill any specks of it,
 * and blend the two ends so the length can repeat without a hard cut.
 * Each corner of the frame is then a mitre through that moulding.
 */
/**
 * A generated frame sometimes sits on a plain white or gray backdrop.
 * The box is the frame itself, in pixel coordinates of this image.
 */
export function plainBackdropBox(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
): { minX: number; minY: number; maxX: number; maxY: number } | null {
  if (width < 16 || height < 16 || pixels.length < width * height * 4) return null;
  const band = Math.max(2, Math.round(Math.min(width, height) * 0.06));
  const rs: number[] = [];
  const gs: number[] = [];
  const bs: number[] = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (x >= band && x < width - band && y >= band && y < height - band) continue;
      const i = (y * width + x) * 4;
      const r = pixels[i];
      const g = pixels[i + 1];
      const b = pixels[i + 2];
      if (luma(r, g, b) < 150 || saturation(r, g, b) > 0.16) continue;
      rs.push(r);
      gs.push(g);
      bs.push(b);
    }
  }
  if (rs.length < 40) return null;
  const bg = { r: median(rs), g: median(gs), b: median(bs) };
  const bgL = luma(bg.r, bg.g, bg.b);
  let minX = width;
  let minY = height;
  let maxX = 0;
  let maxY = 0;
  let count = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const r = pixels[i];
      const g = pixels[i + 1];
      const b = pixels[i + 2];
      const distance = Math.hypot(r - bg.r, g - bg.g, b - bg.b);
      const frame = distance > 36 || luma(r, g, b) < bgL - 40 || saturation(r, g, b) > 0.18;
      if (!frame) continue;
      count += 1;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
  }
  if (count < width * height * 0.08) return null;
  if (minX < width * 0.03 && minY < height * 0.03 && maxX > width * 0.97 && maxY > height * 0.97) return null;
  return { minX, minY, maxX, maxY };
}

/**
 * Clears the backdrop that touches the edge of a moulding sample.
 * The moulding stays, with a transparent background, cropped tight.
 * A sample that is already only moulding is left as it is.
 */
export function removeSampleBackground(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
): { width: number; height: number; data: Uint8ClampedArray } {
  if (width < 2 || height < 2 || pixels.length < width * height * 4) {
    return { width, height, data: pixels };
  }
  const tone = borderTone(pixels, width, height);
  const out = new Uint8ClampedArray(pixels);
  if (!tone) return cropVisible(out, width, height);
  const match = new Uint8Array(width * height);
  for (let i = 0; i < width * height; i++) {
    const offset = i * 4;
    if (out[offset + 3] < 16) {
      match[i] = 1;
      continue;
    }
    const distance = Math.hypot(out[offset] - tone.r, out[offset + 1] - tone.g, out[offset + 2] - tone.b);
    if (distance <= 38) match[i] = 1;
  }
  let kept = 0;
  for (let i = 0; i < match.length; i++) if (!match[i]) kept += 1;
  if (kept < width * height * 0.04) return cropVisible(opaqueCopy(pixels), width, height);

  const backdrop = new Uint8Array(width * height);
  const stack: number[] = [];
  const push = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const index = y * width + x;
    if (backdrop[index] || !match[index]) return;
    backdrop[index] = 1;
    stack.push(index);
  };
  for (let x = 0; x < width; x++) {
    push(x, 0);
    push(x, height - 1);
  }
  for (let y = 0; y < height; y++) {
    push(0, y);
    push(width - 1, y);
  }
  while (stack.length > 0) {
    const index = stack.pop() as number;
    const x = index % width;
    const y = (index - x) / width;
    push(x - 1, y);
    push(x + 1, y);
    push(x, y - 1);
    push(x, y + 1);
  }
  let removed = 0;
  for (let i = 0; i < backdrop.length; i++) {
    if (!backdrop[i]) continue;
    out[i * 4 + 3] = 0;
    removed += 1;
  }
  if (removed < width * height * 0.02) return cropVisible(opaqueCopy(pixels), width, height);
  return cropVisible(out, width, height);
}

function borderTone(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
): { r: number; g: number; b: number } | null {
  const band = Math.max(1, Math.round(Math.min(width, height) * 0.06));
  const rs: number[] = [];
  const gs: number[] = [];
  const bs: number[] = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (x >= band && x < width - band && y >= band && y < height - band) continue;
      const offset = (y * width + x) * 4;
      if (pixels[offset + 3] < 16) continue;
      rs.push(pixels[offset]);
      gs.push(pixels[offset + 1]);
      bs.push(pixels[offset + 2]);
    }
  }
  if (rs.length < 12) return null;
  return { r: median(rs), g: median(gs), b: median(bs) };
}

function opaqueCopy(pixels: Uint8ClampedArray): Uint8ClampedArray {
  const out = new Uint8ClampedArray(pixels);
  for (let i = 3; i < out.length; i += 4) if (out[i] < 16) out[i] = 255;
  return out;
}

function cropVisible(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
): { width: number; height: number; data: Uint8ClampedArray } {
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (pixels[(y * width + x) * 4 + 3] < 16) continue;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
  }
  if (maxX < minX || maxY < minY) return { width, height, data: pixels };
  const outW = maxX - minX + 1;
  const outH = maxY - minY + 1;
  if (outW === width && outH === height) return { width, height, data: pixels };
  const data = new Uint8ClampedArray(outW * outH * 4);
  for (let y = 0; y < outH; y++) {
    const from = ((y + minY) * width + minX) * 4;
    data.set(pixels.subarray(from, from + outW * 4), y * outW * 4);
  }
  return { width: outW, height: outH, data };
}

/** The inner sight edge is the brighter fillet. It belongs at the bottom of a strip. */
export function innerEdgeAtBottom(pixels: Uint8ClampedArray, width: number, height: number): boolean {
  if (width < 4 || height < 8 || pixels.length < width * height * 4) return true;
  const band = Math.max(2, Math.round(height * 0.2));
  const top = bandFillet(pixels, width, 0, band);
  const bottom = bandFillet(pixels, width, height - band, height);
  return bottom + 6 >= top;
}

function bandFillet(pixels: Uint8ClampedArray, width: number, y0: number, y1: number): number {
  let total = 0;
  let count = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const r = pixels[i];
      const g = pixels[i + 1];
      const b = pixels[i + 2];
      total += (r + g + b) / 3 + Math.max(0, r + g - 2 * b) * 0.35;
      count += 1;
    }
  }
  return total / Math.max(1, count);
}

export function finishMouldingStrip(strip: MouldingStrip): MouldingStrip {
  const { width, height, data } = strip;
  if (width < 8 || height < 8 || data.length !== width * height * 4) return strip;
  const wall = wallMask(data, width, height);
  const cropped = cropToMoulding(data, wall, width, height);
  const filled = paleFace(cropped.wall, cropped.width, cropped.height)
    ? cropped.data
    : fillWallPixels(cropped.data, cropped.wall, cropped.width, cropped.height);
  return {
    width: cropped.width,
    height: cropped.height,
    data: blendEnds(filled, cropped.width, cropped.height),
  };
}

/** A light strip with colour only in a thin edge band is the moulding face, not a wall. */
function paleFace(wall: Uint8Array, width: number, height: number): boolean {
  let first = -1;
  let last = -1;
  let rows = 0;
  for (let y = 0; y < height; y++) {
    let colored = false;
    for (let x = 0; x < width; x++) if (!wall[y * width + x]) colored = true;
    if (!colored) continue;
    rows += 1;
    if (first < 0) first = y;
    last = y;
  }
  if (rows === 0) return true;
  const band = last - first + 1;
  const onEdge = first <= 1 || last >= height - 2;
  return onEdge && band <= Math.max(4, height * 0.35) && rows <= band;
}

function wallMask(data: Uint8ClampedArray, width: number, height: number): Uint8Array {
  const lights: RGB[] = [];
  for (let i = 0; i < width * height; i++) {
    const r = data[i * 4];
    const g = data[i * 4 + 1];
    const b = data[i * 4 + 2];
    if (luma(r, g, b) > 160 && saturation(r, g, b) < 0.18) lights.push({ r, g, b });
  }
  const bg = lights.length > 8 ? average(lights) : null;
  const wall = new Uint8Array(width * height);
  for (let i = 0; i < wall.length; i++) {
    const r = data[i * 4];
    const g = data[i * 4 + 1];
    const b = data[i * 4 + 2];
    const sat = saturation(r, g, b);
    const light = luma(r, g, b);
    const nearBg = bg !== null && Math.hypot(r - bg.r, g - bg.g, b - bg.b) < 32 && sat < 0.3;
    if (nearBg || (light > 168 && sat < 0.14)) wall[i] = 1;
  }
  return wall;
}

function cropToMoulding(
  data: Uint8ClampedArray,
  wall: Uint8Array,
  width: number,
  height: number,
): { data: Uint8ClampedArray; wall: Uint8Array; width: number; height: number } {
  const colBad = (x: number) => {
    let count = 0;
    for (let y = 0; y < height; y++) if (wall[y * width + x]) count += 1;
    return count / height > 0.34;
  };
  let bestStart = 0;
  let bestEnd = width - 1;
  let bestLen = 0;
  let run = 0;
  for (let x = 0; x <= width; x++) {
    if (x < width && !colBad(x)) {
      run += 1;
      continue;
    }
    if (run > bestLen) {
      bestLen = run;
      bestEnd = x - 1;
      bestStart = x - run;
    }
    run = 0;
  }
  let x0 = bestLen >= 8 ? bestStart : 0;
  let x1 = bestLen >= 8 ? bestEnd : width - 1;
  const rowBad = (y: number, from: number, to: number) => {
    let count = 0;
    for (let x = from; x <= to; x++) if (wall[y * width + x]) count += 1;
    return count / Math.max(1, to - from + 1) > 0.5;
  };
  let y0 = 0;
  let y1 = height - 1;
  while (y0 < y1 && y1 - y0 > 10 && rowBad(y0, x0, x1)) y0 += 1;
  while (y1 > y0 && y1 - y0 > 10 && rowBad(y1, x0, x1)) y1 -= 1;
  const outW = x1 - x0 + 1;
  const outH = y1 - y0 + 1;
  const out = new Uint8ClampedArray(outW * outH * 4);
  const outWall = new Uint8Array(outW * outH);
  for (let y = 0; y < outH; y++) {
    for (let x = 0; x < outW; x++) {
      const from = ((y + y0) * width + (x + x0)) * 4;
      const to = (y * outW + x) * 4;
      out[to] = data[from];
      out[to + 1] = data[from + 1];
      out[to + 2] = data[from + 2];
      out[to + 3] = 255;
      outWall[y * outW + x] = wall[(y + y0) * width + (x + x0)];
    }
  }
  return { data: out, wall: outWall, width: outW, height: outH };
}

function fillWallPixels(data: Uint8ClampedArray, wall: Uint8Array, width: number, height: number): Uint8ClampedArray {
  const out = data.slice();
  const filled = wall.slice();
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const index = y * width + x;
      if (!filled[index]) continue;
      let found = -1;
      for (let d = 1; d < height && found < 0; d++) {
        if (y - d >= 0 && !wall[(y - d) * width + x]) found = (y - d) * width + x;
        else if (y + d < height && !wall[(y + d) * width + x]) found = (y + d) * width + x;
      }
      if (found < 0) continue;
      out[index * 4] = out[found * 4];
      out[index * 4 + 1] = out[found * 4 + 1];
      out[index * 4 + 2] = out[found * 4 + 2];
      filled[index] = 0;
    }
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const index = y * width + x;
      if (!filled[index]) continue;
      let found = -1;
      for (let d = 1; d < width && found < 0; d++) {
        if (x - d >= 0 && !filled[y * width + (x - d)]) found = y * width + (x - d);
        else if (x + d < width && !filled[y * width + (x + d)]) found = y * width + (x + d);
      }
      if (found < 0) continue;
      out[index * 4] = out[found * 4];
      out[index * 4 + 1] = out[found * 4 + 1];
      out[index * 4 + 2] = out[found * 4 + 2];
    }
  }
  return out;
}

function blendEnds(data: Uint8ClampedArray, width: number, height: number): Uint8ClampedArray {
  const blend = Math.max(2, Math.min(16, Math.floor(width * 0.12)));
  if (width < blend * 2) return data;
  const out = data.slice();
  for (let i = 0; i < blend; i++) {
    const x = width - blend + i;
    const t = (i + 1) / blend;
    const partner = i === blend - 1 ? 0 : i;
    for (let y = 0; y < height; y++) {
      const dest = (y * width + x) * 4;
      const from = (y * width + partner) * 4;
      for (let channel = 0; channel < 3; channel++) {
        out[dest + channel] = Math.round(data[dest + channel] * (1 - t) + data[from + channel] * t);
      }
    }
  }
  return out;
}

function cropRows(data: Uint8ClampedArray, width: number, top: number, bottom: number): MouldingStrip {
  const height = bottom - top + 1;
  const row = width * 4;
  const out = data.slice(top * row, (bottom + 1) * row);
  return { width, height, data: out };
}

function flipVertical(strip: MouldingStrip): MouldingStrip {
  const row = strip.width * 4;
  const out = new Uint8ClampedArray(strip.data.length);
  for (let y = 0; y < strip.height; y++) {
    out.set(strip.data.subarray((strip.height - 1 - y) * row, (strip.height - y) * row), y * row);
  }
  return { width: strip.width, height: strip.height, data: out };
}

function goldScore(strip: MouldingStrip, y0: number, y1: number): number {
  let total = 0;
  let count = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = 0; x < strip.width; x++) {
      const i = (y * strip.width + x) * 4;
      total += strip.data[i] + strip.data[i + 1] - 2 * strip.data[i + 2];
      count += 1;
    }
  }
  return count > 0 ? total / count : 0;
}

function lineDistance(x: number, y: number, line: LineFit): number {
  const vx = x - line.originX;
  const vy = y - line.originY;
  return Math.abs(vx * line.dirY - vy * line.dirX);
}

function colorsFromMask(
  pixels: Uint8ClampedArray,
  mask: Uint8Array,
  width: number,
  height: number,
): FrameColors {
  const samples: { r: number; g: number; b: number; l: number; gold: number }[] = [];
  const stride = Math.max(1, Math.floor(Math.sqrt(mask.length / 4000)));
  for (let y = 0; y < height; y += stride) {
    for (let x = 0; x < width; x += stride) {
      if (!mask[y * width + x]) continue;
      const i = (y * width + x) * 4;
      const r = pixels[i];
      const g = pixels[i + 1];
      const b = pixels[i + 2];
      samples.push({ r, g, b, l: luma(r, g, b), gold: r + g - 2 * b });
    }
  }
  if (samples.length === 0) {
    return { face: '#6d4328', edge: '#3a2416', highlight: '#c4a15a', sight: '#24160e' };
  }
  const byLight = samples.slice().sort((a, b) => a.l - b.l);
  const sight = average(byLight.slice(0, Math.max(1, Math.round(byLight.length * 0.12))));
  const edge = average(byLight.slice(0, Math.max(1, Math.round(byLight.length * 0.28))));
  const midStart = Math.round(byLight.length * 0.3);
  const midEnd = Math.round(byLight.length * 0.75);
  const face = average(byLight.slice(midStart, Math.max(midStart + 1, midEnd)));
  const golds = samples.filter((sample) => sample.gold > 40 && sample.l > 70);
  const highlight =
    golds.length >= 12
      ? average(golds)
      : average(byLight.slice(Math.round(byLight.length * 0.8)));
  return {
    face: hex(face),
    edge: hex(edge),
    highlight: hex(highlight),
    sight: hex(sight),
  };
}

function average(samples: { r: number; g: number; b: number }[]): RGB {
  let r = 0;
  let g = 0;
  let b = 0;
  for (const sample of samples) {
    r += sample.r;
    g += sample.g;
    b += sample.b;
  }
  const n = Math.max(1, samples.length);
  return { r: r / n, g: g / n, b: b / n };
}

function hex(color: RGB): string {
  const channel = (value: number) =>
    Math.max(0, Math.min(255, Math.round(value)))
      .toString(16)
      .padStart(2, '0');
  return `#${channel(color.r)}${channel(color.g)}${channel(color.b)}`;
}

function flatness(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
): { std: number; saturation: number } {
  let n = 0;
  let light = 0;
  let light2 = 0;
  let sat = 0;
  const stride = Math.max(1, Math.floor(Math.sqrt((width * height) / 2000)));
  for (let y = 0; y < height; y += stride) {
    for (let x = 0; x < width; x += stride) {
      const i = (y * width + x) * 4;
      const l = luma(pixels[i], pixels[i + 1], pixels[i + 2]);
      light += l;
      light2 += l * l;
      sat += saturation(pixels[i], pixels[i + 1], pixels[i + 2]);
      n += 1;
    }
  }
  return {
    std: Math.sqrt(Math.max(0, light2 / n - (light / n) ** 2)),
    saturation: sat / n,
  };
}

function quadPoint(pts: { x: number; y: number }[], u: number, v: number) {
  const topX = pts[0].x + (pts[1].x - pts[0].x) * u;
  const topY = pts[0].y + (pts[1].y - pts[0].y) * u;
  const botX = pts[3].x + (pts[2].x - pts[3].x) * u;
  const botY = pts[3].y + (pts[2].y - pts[3].y) * u;
  return { x: topX + (botX - topX) * v, y: topY + (botY - topY) * v };
}

function polygonArea(pts: { x: number; y: number }[]): number {
  let sum = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) / 2;
}

function axisAngle(points: { x: number; y: number }[]): number | null {
  if (points.length < 4) return null;
  let mx = 0;
  let my = 0;
  for (const point of points) {
    mx += point.x;
    my += point.y;
  }
  mx /= points.length;
  my /= points.length;
  let cxx = 0;
  let cyy = 0;
  let cxy = 0;
  for (const point of points) {
    const dx = point.x - mx;
    const dy = point.y - my;
    cxx += dx * dx;
    cyy += dy * dy;
    cxy += dx * dy;
  }
  let angle = 0.5 * Math.atan2(2 * cxy, cxx - cyy);
  if (angle < 0) angle += Math.PI;
  if (angle >= Math.PI) angle -= Math.PI;
  return angle;
}

function angleBin(angle: number): number {
  let turns = angle / Math.PI;
  if (turns < 0) turns += 1;
  return Math.min(11, Math.floor(turns * 12));
}

function binDistance(a: number, b: number): number {
  const delta = Math.abs(a - b);
  return Math.min(delta, 12 - delta);
}

function sampleNearest(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  x: number,
  y: number,
): [number, number, number] | null {
  const px = Math.round(x);
  const py = Math.round(y);
  if (px < 0 || py < 0 || px >= width || py >= height) return null;
  const i = (py * width + px) * 4;
  return [pixels[i], pixels[i + 1], pixels[i + 2]];
}

function sampleBilinear(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  x: number,
  y: number,
): [number, number, number] | null {
  if (x < 0 || y < 0 || x > width - 1 || y > height - 1) return null;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const x1 = Math.min(width - 1, x0 + 1);
  const y1 = Math.min(height - 1, y0 + 1);
  const tx = x - x0;
  const ty = y - y0;
  const i00 = (y0 * width + x0) * 4;
  const i10 = (y0 * width + x1) * 4;
  const i01 = (y1 * width + x0) * 4;
  const i11 = (y1 * width + x1) * 4;
  const alpha =
    pixels[i00 + 3] * (1 - tx) * (1 - ty) +
    pixels[i10 + 3] * tx * (1 - ty) +
    pixels[i01 + 3] * (1 - tx) * ty +
    pixels[i11 + 3] * tx * ty;
  if (alpha < 16) return null;
  const mix = (channel: number) => {
    const top = pixels[i00 + channel] * (1 - tx) + pixels[i10 + channel] * tx;
    const bot = pixels[i01 + channel] * (1 - tx) + pixels[i11 + channel] * tx;
    return Math.round(top * (1 - ty) + bot * ty);
  };
  return [mix(0), mix(1), mix(2)];
}

function luma(r: number, g: number, b: number): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function saturation(r: number, g: number, b: number): number {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  if (max < 1) return 0;
  return (max - min) / max;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const copy = values.slice().sort((a, b) => a - b);
  return copy[copy.length >> 1];
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}
