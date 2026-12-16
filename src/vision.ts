import type { Point, Quad } from './types';

export type DetectResult = {
  quad: Quad;
  confidence: number;
};

type Line = { m: number; c: number };

/**
 * Find the inner opening of a straight-on frame photograph.
 * The opening is the calm rectangle whose border is a strong edge and whose
 * colour differs from the moulding just outside it. Corners are then pulled
 * onto those edges so a slightly tilted photo still fits.
 */
export function detectFrameOpening(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
): DetectResult {
  const fallback = insetQuad(0.18);
  if (width < 16 || height < 16 || pixels.length < width * height * 4) {
    return { quad: fallback, confidence: 0 };
  }

  const gray = toGray(pixels, width, height, 360);
  const blurred = boxBlur(gray.gray, gray.width, gray.height);
  const edges = sobel(blurred, gray.width, gray.height);
  const coarse = searchOpening(blurred, edges, gray.width, gray.height, COARSE);
  const fineInsets = (center: number, min: number, max: number) => {
    const values: number[] = [];
    for (let delta = -0.03; delta <= 0.0301; delta += 0.01) {
      const next = center + delta;
      if (next >= min && next <= max) values.push(next);
    }
    return values.length > 0 ? values : [center];
  };
  const fine = searchOpening(
    blurred,
    edges,
    gray.width,
    gray.height,
    fineInsets(coarse.l, 0.03, 0.46),
    fineInsets(coarse.t, 0.03, 0.46),
    fineInsets(1 - coarse.r, 0.03, 0.46),
    fineInsets(1 - coarse.b, 0.03, 0.46),
  );

  const rect = rectQuad(fine.l, fine.t, fine.r, fine.b);
  const perspective = refinePerspective(edges, gray.width, gray.height, fine);
  const quad = perspective ?? rect;
  const gap =
    fine.second < 0 ? 1 : (fine.score - fine.second) / (fine.score + 1e-6);
  const confidence =
    fine.score <= 0 ? 0 : clamp01(fine.score * (0.55 + 0.45 * clamp01(gap)));

  return { quad, confidence };
}

export function homography(from: Quad, to: Quad): number[] | null {
  const matrix: number[][] = [];
  for (let i = 0; i < 4; i++) {
    const x = from[i].x;
    const y = from[i].y;
    const u = to[i].x;
    const v = to[i].y;
    if (![x, y, u, v].every(Number.isFinite)) return null;
    matrix.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u]);
    matrix.push([0, 0, 0, x, y, 1, -v * x, -v * y, v]);
  }
  const solved = solve(matrix);
  if (!solved) return null;
  return [...solved, 1];
}

export function applyHomography(h: number[], x: number, y: number): Point | null {
  const w = h[6] * x + h[7] * y + h[8];
  if (!Number.isFinite(w) || Math.abs(w) < 1e-8) return null;
  const px = (h[0] * x + h[1] * y + h[2]) / w;
  const py = (h[3] * x + h[4] * y + h[5]) / w;
  if (!Number.isFinite(px) || !Number.isFinite(py)) return null;
  return { x: px, y: py };
}

export function mapPoint(from: Quad, to: Quad, point: Point): Point | null {
  const h = homography(from, to);
  if (!h) return null;
  return applyHomography(h, point.x, point.y);
}

const COARSE = [0.05, 0.08, 0.11, 0.14, 0.18, 0.22, 0.27, 0.32, 0.38, 0.44];

type Edges = { mag: Float64Array; gx: Float64Array; gy: Float64Array };

type Candidate = {
  score: number;
  second: number;
  l: number;
  t: number;
  r: number;
  b: number;
};

function searchOpening(
  gray: Float64Array,
  edges: Edges,
  width: number,
  height: number,
  lefts: number[],
  tops: number[] = lefts,
  rights: number[] = lefts,
  bottoms: number[] = lefts,
): Candidate {
  let best: Candidate = { score: -1, second: -1, l: 0.18, t: 0.18, r: 0.82, b: 0.82 };
  for (const l of lefts) {
    for (const t of tops) {
      for (const ri of rights) {
        for (const bi of bottoms) {
          const r = 1 - ri;
          const b = 1 - bi;
          if (r - l < 0.18 || b - t < 0.18) continue;
          const score = scoreRect(l, t, r, b, gray, edges, width, height);
          const candidate = { score, second: -1, l, t, r, b };
          if (score > best.score) {
            if (separated(best, candidate) && best.score > best.second) best.second = best.score;
            best = { ...candidate, second: best.second };
          } else if (score > best.second && separated(candidate, best)) {
            best.second = score;
          }
        }
      }
    }
  }
  return best;
}

function separated(a: Candidate, b: Candidate): boolean {
  if (a.score < 0) return true;
  return Math.hypot(a.l - b.l, a.t - b.t, a.r - b.r, a.b - b.b) > 0.12;
}

function scoreRect(
  l: number,
  t: number,
  r: number,
  b: number,
  gray: Float64Array,
  edges: Edges,
  width: number,
  height: number,
): number {
  const x0 = l * (width - 1);
  const y0 = t * (height - 1);
  const x1 = r * (width - 1);
  const y1 = b * (height - 1);
  if (x1 - x0 < 8 || y1 - y0 < 8) return 0;

  const samples = 28;
  let edge = 0;
  for (let i = 0; i <= samples; i++) {
    const fx = x0 + ((x1 - x0) * i) / samples;
    const fy = y0 + ((y1 - y0) * i) / samples;
    edge += bandMag(edges.mag, width, height, fx, y0, 0, 1);
    edge += bandMag(edges.mag, width, height, fx, y1, 0, 1);
    edge += bandMag(edges.mag, width, height, x0, fy, 1, 0);
    edge += bandMag(edges.mag, width, height, x1, fy, 1, 0);
  }
  const edgeMean = edge / ((samples + 1) * 4);
  if (edgeMean < 8) return 0;

  let sum = 0;
  let sum2 = 0;
  let magSum = 0;
  let n = 0;
  for (let iy = 1; iy <= 4; iy++) {
    for (let ix = 1; ix <= 4; ix++) {
      const x = x0 + ((x1 - x0) * ix) / 5;
      const y = y0 + ((y1 - y0) * iy) / 5;
      const lum = sample(gray, width, height, x, y);
      sum += lum;
      sum2 += lum * lum;
      magSum += sample(edges.mag, width, height, x, y);
      n += 1;
    }
  }
  const mean = sum / n;
  const std = Math.sqrt(Math.max(0, sum2 / n - mean * mean));
  const interiorMag = magSum / n;

  const out = Math.max(3, Math.min(x1 - x0, y1 - y0) * 0.08);
  let band = 0;
  let bandN = 0;
  for (let i = 0; i <= samples; i++) {
    const fx = x0 + ((x1 - x0) * i) / samples;
    const fy = y0 + ((y1 - y0) * i) / samples;
    band += sample(gray, width, height, fx, y0 - out);
    band += sample(gray, width, height, fx, y1 + out);
    band += sample(gray, width, height, x0 - out, fy);
    band += sample(gray, width, height, x1 + out, fy);
    bandN += 4;
  }
  const contrast = Math.abs(mean - band / bandN) / 255;
  const calm = 1 / (1 + std / 12);
  const sharp = edgeMean / (edgeMean + interiorMag + 5);
  return sharp * calm * (0.25 + contrast);
}

function refinePerspective(
  edges: Edges,
  width: number,
  height: number,
  rect: Candidate,
): Quad | null {
  const x0 = rect.l * (width - 1);
  const y0 = rect.t * (height - 1);
  const x1 = rect.r * (width - 1);
  const y1 = rect.b * (height - 1);
  const search = Math.max(4, Math.min(width, height) * 0.045);
  const top = fitHorizontal(edges, width, height, x0, x1, y0, search);
  const bottom = fitHorizontal(edges, width, height, x0, x1, y1, search);
  const left = fitVertical(edges, width, height, y0, y1, x0, search);
  const right = fitVertical(edges, width, height, y0, y1, x1, search);
  if (!top || !bottom || !left || !right) return null;

  const tl = intersect(top, left);
  const tr = intersect(top, right);
  const br = intersect(bottom, right);
  const bl = intersect(bottom, left);
  if (!tl || !tr || !br || !bl) return null;
  const pixels = [tl, tr, br, bl];
  if (!quadOk(pixels, width, height)) return null;
  const drift = Math.max(
    Math.abs(tl.y - y0),
    Math.abs(tr.y - y0),
    Math.abs(bl.y - y1),
    Math.abs(br.y - y1),
    Math.abs(tl.x - x0),
    Math.abs(bl.x - x0),
    Math.abs(tr.x - x1),
    Math.abs(br.x - x1),
  );
  if (drift > search * 2.2) return null;
  return pixels.map((point) => ({
    x: clamp01(point.x / (width - 1)),
    y: clamp01(point.y / (height - 1)),
  })) as Quad;
}

function fitHorizontal(
  edges: Edges,
  width: number,
  height: number,
  x0: number,
  x1: number,
  yEst: number,
  search: number,
): Line | null {
  const pts: Point[] = [];
  for (let i = 1; i <= 8; i++) {
    const x = Math.round(x0 + ((x1 - x0) * i) / 9);
    let bestY = yEst;
    let best = 0;
    const yStart = Math.max(1, Math.round(yEst - search));
    const yEnd = Math.min(height - 2, Math.round(yEst + search));
    for (let y = yStart; y <= yEnd; y++) {
      const value = Math.abs(edges.gy[y * width + x] ?? 0);
      if (value > best) {
        best = value;
        bestY = y;
      }
    }
    if (best > 12) pts.push({ x, y: bestY });
  }
  return fitLine(pts);
}

function fitVertical(
  edges: Edges,
  width: number,
  height: number,
  y0: number,
  y1: number,
  xEst: number,
  search: number,
): Line | null {
  const pts: Point[] = [];
  for (let i = 1; i <= 8; i++) {
    const y = Math.max(1, Math.min(height - 2, Math.round(y0 + ((y1 - y0) * i) / 9)));
    let bestX = xEst;
    let best = 0;
    const xStart = Math.max(1, Math.round(xEst - search));
    const xEnd = Math.min(width - 2, Math.round(xEst + search));
    for (let x = xStart; x <= xEnd; x++) {
      const value = Math.abs(edges.gx[y * width + x] ?? 0);
      if (value > best) {
        best = value;
        bestX = x;
      }
    }
    if (best > 12) pts.push({ x: y, y: bestX });
  }
  return fitLine(pts);
}

function fitLine(pts: Point[]): Line | null {
  if (pts.length < 4) return null;
  let n = 0;
  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let sxy = 0;
  for (const point of pts) {
    n += 1;
    sx += point.x;
    sy += point.y;
    sxx += point.x * point.x;
    sxy += point.x * point.y;
  }
  const denom = n * sxx - sx * sx;
  if (Math.abs(denom) < 1e-6) return null;
  const m = (n * sxy - sx * sy) / denom;
  const c = (sy - m * sx) / n;
  return { m, c };
}

function intersect(horizontal: Line, vertical: Line): Point | null {
  const denom = 1 - vertical.m * horizontal.m;
  if (Math.abs(denom) < 1e-6) return null;
  const x = (vertical.m * horizontal.c + vertical.c) / denom;
  const y = horizontal.m * x + horizontal.c;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  return { x, y };
}

function quadOk(points: Point[], width: number, height: number): boolean {
  let sign = 0;
  let area = 0;
  for (let i = 0; i < 4; i++) {
    const a = points[i];
    const b = points[(i + 1) % 4];
    const c = points[(i + 2) % 4];
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    area += a.x * b.y - a.y * b.x;
    if (Math.abs(cross) < 1) continue;
    const next = Math.sign(cross);
    if (sign === 0) sign = next;
    else if (next !== sign) return false;
  }
  if (Math.abs(area) / 2 < width * height * 0.04) return false;
  return points.every(
    (point) => point.x >= -0.02 * width && point.x <= 1.02 * width && point.y >= -0.02 * height && point.y <= 1.02 * height,
  );
}

function rectQuad(l: number, t: number, r: number, b: number): Quad {
  return [
    { x: l, y: t },
    { x: r, y: t },
    { x: r, y: b },
    { x: l, y: b },
  ];
}

function insetQuad(inset: number): Quad {
  return rectQuad(inset, inset, 1 - inset, 1 - inset);
}

function toGray(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  maxSide: number,
): { gray: Float64Array; width: number; height: number } {
  const scale = Math.min(1, maxSide / Math.max(width, height));
  const nw = Math.max(32, Math.round(width * scale));
  const nh = Math.max(32, Math.round(height * scale));
  const gray = new Float64Array(nw * nh);
  for (let y = 0; y < nh; y++) {
    const y0 = Math.floor((y * height) / nh);
    const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * height) / nh));
    for (let x = 0; x < nw; x++) {
      const x0 = Math.floor((x * width) / nw);
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * width) / nw));
      let sum = 0;
      let n = 0;
      for (let sy = y0; sy < y1; sy++) {
        for (let sx = x0; sx < x1; sx++) {
          const i = (sy * width + sx) * 4;
          sum += 0.2126 * pixels[i] + 0.7152 * pixels[i + 1] + 0.0722 * pixels[i + 2];
          n += 1;
        }
      }
      gray[y * nw + x] = sum / n;
    }
  }
  return { gray, width: nw, height: nh };
}

function boxBlur(src: Float64Array, width: number, height: number): Float64Array {
  const tmp = new Float64Array(src.length);
  const out = new Float64Array(src.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sum = 0;
      let n = 0;
      for (let k = -1; k <= 1; k++) {
        const xx = x + k;
        if (xx < 0 || xx >= width) continue;
        sum += src[y * width + xx];
        n += 1;
      }
      tmp[y * width + x] = sum / n;
    }
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let sum = 0;
      let n = 0;
      for (let k = -1; k <= 1; k++) {
        const yy = y + k;
        if (yy < 0 || yy >= height) continue;
        sum += tmp[yy * width + x];
        n += 1;
      }
      out[y * width + x] = sum / n;
    }
  }
  return out;
}

function sobel(gray: Float64Array, width: number, height: number): Edges {
  const mag = new Float64Array(width * height);
  const gx = new Float64Array(width * height);
  const gy = new Float64Array(width * height);
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      const a = gray[i - width - 1];
      const b = gray[i - width];
      const c = gray[i - width + 1];
      const d = gray[i - 1];
      const f = gray[i + 1];
      const g = gray[i + width - 1];
      const h = gray[i + width];
      const k = gray[i + width + 1];
      const sx = -a + c - 2 * d + 2 * f - g + k;
      const sy = -a - 2 * b - c + g + 2 * h + k;
      gx[i] = sx;
      gy[i] = sy;
      mag[i] = Math.hypot(sx, sy);
    }
  }
  return { mag, gx, gy };
}

function sample(data: Float64Array, width: number, height: number, x: number, y: number): number {
  const xx = Math.max(0, Math.min(width - 1, Math.round(x)));
  const yy = Math.max(0, Math.min(height - 1, Math.round(y)));
  return data[yy * width + xx] ?? 0;
}

function bandMag(
  mag: Float64Array,
  width: number,
  height: number,
  x: number,
  y: number,
  nx: number,
  ny: number,
): number {
  let best = 0;
  for (const delta of [-2, -1, 0, 1, 2]) {
    best = Math.max(best, sample(mag, width, height, x + nx * delta, y + ny * delta));
  }
  return best;
}

function solve(matrix: number[][]): number[] | null {
  const n = 8;
  const m = matrix.map((row) => row.slice());
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let row = col + 1; row < n; row++) {
      if (Math.abs(m[row][col]) > Math.abs(m[pivot][col])) pivot = row;
    }
    if (Math.abs(m[pivot][col]) < 1e-10) return null;
    if (pivot !== col) {
      const swap = m[col];
      m[col] = m[pivot];
      m[pivot] = swap;
    }
    const div = m[col][col];
    for (let c = col; c <= n; c++) m[col][c] /= div;
    for (let row = 0; row < n; row++) {
      if (row === col) continue;
      const factor = m[row][col];
      if (factor === 0) continue;
      for (let c = col; c <= n; c++) m[row][c] -= factor * m[col][c];
    }
  }
  return m.map((row) => row[n]);
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}
