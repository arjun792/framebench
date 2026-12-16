import type { Point, Quad } from './types';

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function clampNumber(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return clamp(value, min, max);
}

export function outsideSize(
  artW: number,
  artH: number,
  mount: number,
  frame: number,
): { w: number; h: number } {
  return {
    w: artW + 2 * mount + 2 * frame,
    h: artH + 2 * mount + 2 * frame,
  };
}

export function aspectMismatch(imgW: number, imgH: number, artW: number, artH: number): boolean {
  if (imgW <= 0 || imgH <= 0 || artW <= 0 || artH <= 0) return false;
  const picture = imgW / imgH;
  const opening = artW / artH;
  return Math.abs(picture - opening) / opening > 0.03;
}

export function applyCorner(quad: Quad, index: number, x: number, y: number): Quad {
  const q = quad.map((point) => ({ x: point.x, y: point.y })) as Quad;
  q[index] = { x: clamp(x, 0.02, 0.98), y: clamp(y, 0.02, 0.98) };
  const minGap = 0.08;
  const [tl, tr, br, bl] = q;
  if (tr.x < tl.x + minGap) {
    if (index === 1) tr.x = tl.x + minGap;
    else tl.x = tr.x - minGap;
  }
  if (br.x < bl.x + minGap) {
    if (index === 2) br.x = bl.x + minGap;
    else bl.x = br.x - minGap;
  }
  if (bl.y < tl.y + minGap) {
    if (index === 3) bl.y = tl.y + minGap;
    else tl.y = bl.y - minGap;
  }
  if (br.y < tr.y + minGap) {
    if (index === 2) br.y = tr.y + minGap;
    else tr.y = br.y - minGap;
  }
  return q.map((point) => ({
    x: clamp(point.x, 0.02, 0.98),
    y: clamp(point.y, 0.02, 0.98),
  })) as Quad;
}

export type Affine = {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
};

/** Affine map sending three source points to three destination points. */
export function affineFromTriangles(
  sx0: number,
  sy0: number,
  sx1: number,
  sy1: number,
  sx2: number,
  sy2: number,
  d0: Point,
  d1: Point,
  d2: Point,
): Affine | null {
  const denom = sx0 * (sy1 - sy2) + sx1 * (sy2 - sy0) + sx2 * (sy0 - sy1);
  if (!Number.isFinite(denom) || Math.abs(denom) < 1e-8) return null;
  return {
    a: (d0.x * (sy1 - sy2) + d1.x * (sy2 - sy0) + d2.x * (sy0 - sy1)) / denom,
    c: (d0.x * (sx2 - sx1) + d1.x * (sx0 - sx2) + d2.x * (sx1 - sx0)) / denom,
    e:
      (d0.x * (sx1 * sy2 - sx2 * sy1) +
        d1.x * (sx2 * sy0 - sx0 * sy2) +
        d2.x * (sx0 * sy1 - sx1 * sy0)) /
      denom,
    b: (d0.y * (sy1 - sy2) + d1.y * (sy2 - sy0) + d2.y * (sy0 - sy1)) / denom,
    d: (d0.y * (sx2 - sx1) + d1.y * (sx0 - sx2) + d2.y * (sx1 - sx0)) / denom,
    f:
      (d0.y * (sx1 * sy2 - sx2 * sy1) +
        d1.y * (sx2 * sy0 - sx0 * sy2) +
        d2.y * (sx0 * sy1 - sx1 * sy0)) /
      denom,
  };
}

export function applyAffine(m: Affine, x: number, y: number): Point {
  return { x: m.a * x + m.c * y + m.e, y: m.b * x + m.d * y + m.f };
}
