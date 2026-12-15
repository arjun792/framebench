import { affineFromTriangles } from './geometry';
import { BENCH, NO_FRAME_ID, PAPER } from './presets';
import type { FrameLook } from './presets';
import { sanitizeColor } from './sanitize';
import type { FitMode, Point, Quad } from './types';
import { applyHomography, homography } from './vision';

export type StageLayout = {
  mode: 'virtual' | 'photo';
  dpr: number;
  viewW: number;
  viewH: number;
  photoX: number;
  photoY: number;
  photoW: number;
  photoH: number;
};

export type ComposeRequest = {
  canvas: HTMLCanvasElement;
  cssWidth: number;
  cssHeight: number;
  dpr: number;
  art: ImageBitmap | null;
  artWidthIn: number;
  artHeightIn: number;
  fit: FitMode;
  mountColor: string;
  mountImage: ImageBitmap | null;
  mountWidthIn: number;
  linerOn: boolean;
  linerColor: string;
  linerRevealIn: number;
  frameWidthIn: number;
  frameStyle: FrameLook | null;
  moulding: ImageBitmap | null;
  framePhoto: ImageBitmap | null;
  opening: Quad | null;
  glass: boolean;
};

export function compose(req: ComposeRequest): StageLayout {
  const cssWidth = Math.max(1, req.cssWidth);
  const cssHeight = Math.max(1, req.cssHeight);
  const dpr = req.framePhoto ? Math.min(req.dpr, 1.5) : req.dpr;
  const width = Math.max(1, Math.round(cssWidth * dpr));
  const height = Math.max(1, Math.round(cssHeight * dpr));
  const canvas = req.canvas;
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return emptyLayout(dpr, cssWidth, cssHeight);
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = BENCH;
  ctx.fillRect(0, 0, width, height);

  if (req.framePhoto) {
    return composePhoto(ctx, req, width, height, cssWidth, cssHeight, dpr);
  }
  composeVirtual(ctx, req, width, height, dpr);
  return {
    mode: 'virtual',
    dpr,
    viewW: cssWidth,
    viewH: cssHeight,
    photoX: 0,
    photoY: 0,
    photoW: 0,
    photoH: 0,
  };
}

export function drawGuide(canvas: HTMLCanvasElement, layout: StageLayout, quad: Quad | null) {
  const width = Math.max(1, Math.round(layout.viewW * layout.dpr));
  const height = Math.max(1, Math.round(layout.viewH * layout.dpr));
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, width, height);
  if (!quad || layout.mode !== 'photo' || layout.photoW < 1) return;
  const dpr = layout.dpr;
  const points = quad.map((point) => ({
    x: (layout.photoX + point.x * layout.photoW) * dpr,
    y: (layout.photoY + point.y * layout.photoH) * dpr,
  }));
  strokePoly(ctx, points, 'rgba(20, 12, 8, 0.85)', Math.max(3, 4 * dpr));
  strokePoly(ctx, points, 'rgba(255, 250, 240, 0.95)', Math.max(1.25, 1.5 * dpr));
}

function composePhoto(
  ctx: CanvasRenderingContext2D,
  req: ComposeRequest,
  width: number,
  height: number,
  cssWidth: number,
  cssHeight: number,
  dpr: number,
): StageLayout {
  const photo = req.framePhoto;
  const opening = req.opening;
  if (!photo) return emptyLayout(dpr, cssWidth, cssHeight);
  const pad = 28 * dpr;
  const scale = Math.min((width - pad * 2) / photo.width, (height - pad * 2) / photo.height);
  const dw = photo.width * scale;
  const dh = photo.height * scale;
  const dx = (width - dw) / 2;
  const dy = (height - dh) / 2;
  ctx.drawImage(photo, dx, dy, dw, dh);

  if (opening) {
    const dest = opening.map((point) => ({
      x: dx + point.x * dw,
      y: dy + point.y * dh,
    })) as Quad;
    const stack = renderStack(req, dest);
    warpMesh(ctx, stack, dest);
  }

  return {
    mode: 'photo',
    dpr,
    viewW: cssWidth,
    viewH: cssHeight,
    photoX: dx / dpr,
    photoY: dy / dpr,
    photoW: dw / dpr,
    photoH: dh / dpr,
  };
}

function composeVirtual(
  ctx: CanvasRenderingContext2D,
  req: ComposeRequest,
  width: number,
  height: number,
  dpr: number,
) {
  const frameIn = req.frameStyle || req.moulding ? req.frameWidthIn : 0;
  const mountIn = Math.max(0, req.mountWidthIn);
  const outerWIn = req.artWidthIn + 2 * mountIn + 2 * frameIn;
  const outerHIn = req.artHeightIn + 2 * mountIn + 2 * frameIn;
  const pad = 36 * dpr;
  const ppi = Math.min((width - pad * 2) / outerWIn, (height - pad * 2) / outerHIn);
  const artW = req.artWidthIn * ppi;
  const artH = req.artHeightIn * ppi;
  const mount = mountIn * ppi;
  const frame = frameIn * ppi;
  const outerW = artW + mount * 2 + frame * 2;
  const outerH = artH + mount * 2 + frame * 2;
  const x = (width - outerW) / 2;
  const y = (height - outerH) / 2;

  ctx.save();
  ctx.shadowColor = 'rgba(36, 24, 16, 0.28)';
  ctx.shadowBlur = 22 * dpr;
  ctx.shadowOffsetY = 12 * dpr;
  ctx.fillStyle = '#3a2416';
  ctx.fillRect(x, y, outerW, outerH);
  ctx.restore();

  if (frame > 1) {
    if (req.moulding) paintTexturedFrame(ctx, x, y, outerW, outerH, frame, req.moulding);
    else if (req.frameStyle) paintProceduralFrame(ctx, x, y, outerW, outerH, frame, req.frameStyle);
  }
  paintStack(ctx, {
    x: x + frame,
    y: y + frame,
    artW,
    artH,
    mount,
    liner: linerPx(req, mount),
    mountColor: sanitizeColor(req.mountColor, '#f3e6c8'),
    mountImage: req.mountImage,
    linerColor: sanitizeColor(req.linerColor, '#2a2a2a'),
    art: req.art,
    fit: req.fit,
    glass: req.glass,
  });
}

function renderStack(req: ComposeRequest, dest: Quad): HTMLCanvasElement {
  const top = Math.hypot(dest[1].x - dest[0].x, dest[1].y - dest[0].y);
  const side = Math.hypot(dest[3].x - dest[0].x, dest[3].y - dest[0].y);
  const destLong = Math.max(top, side, 32);
  const mountIn = Math.max(0, req.mountWidthIn);
  const stackLongIn = Math.max(req.artWidthIn, req.artHeightIn) + 2 * mountIn;
  let ppi = destLong / Math.max(0.5, stackLongIn);
  ppi = Math.min(220, Math.max(24, ppi));
  let artW = req.artWidthIn * ppi;
  let artH = req.artHeightIn * ppi;
  let mount = mountIn * ppi;
  const long = Math.max(artW + mount * 2, artH + mount * 2);
  if (long > 1600) {
    const k = 1600 / long;
    artW *= k;
    artH *= k;
    mount *= k;
  }
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(2, Math.round(artW + mount * 2));
  canvas.height = Math.max(2, Math.round(artH + mount * 2));
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  paintStack(ctx, {
    x: 0,
    y: 0,
    artW,
    artH,
    mount,
    liner: linerPx(req, mount),
    mountColor: sanitizeColor(req.mountColor, '#f3e6c8'),
    mountImage: req.mountImage,
    linerColor: sanitizeColor(req.linerColor, '#2a2a2a'),
    art: req.art,
    fit: req.fit,
    glass: req.glass,
  });
  return canvas;
}

type Stack = {
  x: number;
  y: number;
  artW: number;
  artH: number;
  mount: number;
  liner: number;
  mountColor: string;
  mountImage: ImageBitmap | null;
  linerColor: string;
  art: ImageBitmap | null;
  fit: FitMode;
  glass: boolean;
};

function paintStack(ctx: CanvasRenderingContext2D, stack: Stack) {
  const { x, y, artW, artH, mount, liner } = stack;
  const outerW = artW + mount * 2;
  const outerH = artH + mount * 2;
  ctx.fillStyle = stack.mountColor;
  ctx.fillRect(x, y, outerW, outerH);
  if (stack.mountImage && mount > 0) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, outerW, outerH);
    ctx.rect(x + mount, y + mount, artW, artH);
    ctx.clip('evenodd');
    ctx.drawImage(stack.mountImage, x, y, outerW, outerH);
    ctx.restore();
  }
  if (liner > 1) {
    ctx.fillStyle = stack.linerColor;
    ctx.fillRect(x + mount - liner, y + mount - liner, artW + liner * 2, artH + liner * 2);
  }
  const ax = x + mount;
  const ay = y + mount;
  ctx.save();
  ctx.beginPath();
  ctx.rect(ax, ay, artW, artH);
  ctx.clip();
  ctx.fillStyle = PAPER;
  ctx.fillRect(ax, ay, artW, artH);
  if (stack.art) drawFitted(ctx, stack.art, ax, ay, artW, artH, stack.fit);
  if (stack.glass) drawGlass(ctx, ax, ay, artW, artH);
  drawInnerShadow(ctx, ax, ay, artW, artH);
  ctx.restore();
}

function linerPx(req: ComposeRequest, mountPx: number): number {
  if (!req.linerOn || req.mountWidthIn < 0.5 || mountPx < 4) return 0;
  const reveal = Math.min(req.linerRevealIn, Math.max(0.125, req.mountWidthIn - 0.125));
  return Math.min(mountPx * 0.72, (reveal / req.mountWidthIn) * mountPx);
}

function drawFitted(
  ctx: CanvasRenderingContext2D,
  image: ImageBitmap,
  x: number,
  y: number,
  w: number,
  h: number,
  fit: FitMode,
) {
  const scale =
    fit === 'cover'
      ? Math.max(w / image.width, h / image.height)
      : Math.min(w / image.width, h / image.height);
  const dw = image.width * scale;
  const dh = image.height * scale;
  ctx.drawImage(image, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
}

function drawGlass(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) {
  const gloss = ctx.createLinearGradient(x, y, x + w * 0.2, y + h * 0.55);
  gloss.addColorStop(0, 'rgba(255,255,255,0.2)');
  gloss.addColorStop(0.45, 'rgba(255,255,255,0.04)');
  gloss.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = gloss;
  ctx.fillRect(x, y, w, h);
}

function drawInnerShadow(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) {
  const depth = Math.max(6, Math.min(w, h) * 0.06);
  const edges: [number, number, number, number, number, number][] = [
    [x, y, x, y + depth, 0, 1],
    [x, y + h, x, y + h - depth, 0, -1],
    [x, y, x + depth, y, 1, 0],
    [x + w, y, x + w - depth, y, -1, 0],
  ];
  for (const [x0, y0, x1, y1] of edges) {
    const gradient = ctx.createLinearGradient(x0, y0, x1, y1);
    gradient.addColorStop(0, 'rgba(20, 12, 8, 0.28)');
    gradient.addColorStop(1, 'rgba(20, 12, 8, 0)');
    ctx.fillStyle = gradient;
    if (x0 === x1) ctx.fillRect(x, Math.min(y0, y1), w, depth);
    else ctx.fillRect(Math.min(x0, x1), y, depth, h);
  }
}

function paintProceduralFrame(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  t: number,
  style: FrameLook,
) {
  const outer = rectPoints(x, y, w, h);
  const inner = rectPoints(x + t, y + t, w - t * 2, h - t * 2);
  const sides = [
    { poly: [outer[0], outer[1], inner[1], inner[0]], horizontal: true },
    { poly: [outer[1], outer[2], inner[2], inner[1]], horizontal: false },
    { poly: [outer[2], outer[3], inner[3], inner[2]], horizontal: true },
    { poly: [outer[3], outer[0], inner[0], inner[3]], horizontal: false },
  ];
  sides.forEach((side, index) => {
    ctx.save();
    clipPoly(ctx, side.poly);
    const gradient = side.horizontal
      ? ctx.createLinearGradient(x, side.poly[0].y, x, side.poly[2].y)
      : ctx.createLinearGradient(side.poly[0].x, y, side.poly[2].x, y);
    gradient.addColorStop(0, style.edge);
    gradient.addColorStop(0.12, style.highlight);
    gradient.addColorStop(0.3, style.face);
    gradient.addColorStop(0.78, style.face);
    gradient.addColorStop(0.92, style.edge);
    gradient.addColorStop(1, style.sight);
    ctx.fillStyle = gradient;
    ctx.fillRect(x - 2, y - 2, w + 4, h + 4);
    if (style.grain) paintGrain(ctx, side.poly, style, side.horizontal, index);
    if (style.speck) paintSpecks(ctx, x, y, w, h, style, index);
    ctx.restore();
  });
  strokeMiters(ctx, outer, inner);
}

function paintTexturedFrame(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  t: number,
  image: ImageBitmap,
) {
  const outer = rectPoints(x, y, w, h);
  const inner = rectPoints(x + t, y + t, w - t * 2, h - t * 2);
  ctx.save();
  ctx.beginPath();
  tracePoly(ctx, outer);
  tracePoly(ctx, inner);
  ctx.fillStyle = '#2a2118';
  ctx.fill('evenodd');
  ctx.restore();

  const sides: { poly: Point[]; ox: number; oy: number; angle: number; length: number }[] = [
    { poly: [outer[0], outer[1], inner[1], inner[0]], ox: x, oy: y, angle: 0, length: w },
    { poly: [outer[1], outer[2], inner[2], inner[1]], ox: x + w, oy: y, angle: Math.PI / 2, length: h },
    { poly: [outer[2], outer[3], inner[3], inner[2]], ox: x + w, oy: y + h, angle: Math.PI, length: w },
    { poly: [outer[3], outer[0], inner[0], inner[3]], ox: x, oy: y + h, angle: -Math.PI / 2, length: h },
  ];
  for (const side of sides) {
    ctx.save();
    clipPoly(ctx, growFromCenter(side.poly, 1.25));
    ctx.translate(side.ox, side.oy);
    ctx.rotate(side.angle);
    const tile = Math.max(t * 1.4, t * (image.width / Math.max(1, image.height)));
    for (let px = -2; px < side.length + tile; px += tile) {
      ctx.drawImage(image, px, 0, tile + 1, t + 1);
    }
    const lip = ctx.createLinearGradient(0, 0, 0, t);
    lip.addColorStop(0, 'rgba(18, 10, 6, 0.4)');
    lip.addColorStop(0.04, 'rgba(255, 236, 214, 0.12)');
    lip.addColorStop(0.1, 'rgba(255, 236, 214, 0)');
    lip.addColorStop(0.9, 'rgba(0, 0, 0, 0)');
    lip.addColorStop(1, 'rgba(12, 8, 6, 0.22)');
    ctx.fillStyle = lip;
    ctx.fillRect(-4, 0, side.length + 8, t);
    ctx.restore();
  }
  strokePoly(ctx, outer, 'rgba(24, 14, 8, 0.55)', Math.max(1, t * 0.035));
  strokePoly(ctx, inner, 'rgba(24, 14, 8, 0.4)', Math.max(1, t * 0.03));
  strokeMiters(ctx, outer, inner);
}

function growFromCenter(points: Point[], amount: number): Point[] {
  let cx = 0;
  let cy = 0;
  for (const point of points) {
    cx += point.x;
    cy += point.y;
  }
  cx /= points.length;
  cy /= points.length;
  return points.map((point) => {
    const dx = point.x - cx;
    const dy = point.y - cy;
    const len = Math.hypot(dx, dy) || 1;
    return { x: point.x + (dx / len) * amount, y: point.y + (dy / len) * amount };
  });
}

function paintGrain(
  ctx: CanvasRenderingContext2D,
  poly: Point[],
  style: FrameLook,
  horizontal: boolean,
  index: number,
) {
  const minX = Math.min(...poly.map((point) => point.x));
  const maxX = Math.max(...poly.map((point) => point.x));
  const minY = Math.min(...poly.map((point) => point.y));
  const maxY = Math.max(...poly.map((point) => point.y));
  const span = horizontal ? maxY - minY : maxX - minX;
  ctx.save();
  ctx.globalAlpha = 0.18;
  ctx.strokeStyle = style.edge;
  ctx.lineWidth = Math.max(1, span * 0.035);
  const rng = mulberry32(style.seed + index * 17);
  for (let i = 0; i < 5; i++) {
    const p = 0.22 + (i / 5) * 0.58;
    const phase = rng() * 6;
    ctx.beginPath();
    if (horizontal) {
      const py = minY + span * p;
      for (let px = minX; px <= maxX; px += 8) {
        const wave = Math.sin(px * 0.03 + phase) * span * 0.04;
        if (px === minX) ctx.moveTo(px, py + wave);
        else ctx.lineTo(px, py + wave);
      }
    } else {
      const px = minX + span * p;
      for (let py = minY; py <= maxY; py += 8) {
        const wave = Math.sin(py * 0.03 + phase) * span * 0.04;
        if (py === minY) ctx.moveTo(px + wave, py);
        else ctx.lineTo(px + wave, py);
      }
    }
    ctx.stroke();
  }
  ctx.restore();
}

function paintSpecks(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  style: FrameLook,
  index: number,
) {
  const rng = mulberry32(style.seed + 90 + index);
  ctx.save();
  ctx.fillStyle = style.highlight;
  for (let i = 0; i < 16; i++) {
    ctx.globalAlpha = 0.12 + rng() * 0.35;
    ctx.fillRect(x + rng() * w, y + rng() * h, 1.4, 1.4);
  }
  ctx.restore();
}

function warpMesh(ctx: CanvasRenderingContext2D, source: HTMLCanvasElement, dest: Quad) {
  const sw = source.width;
  const sh = source.height;
  const src: Quad = [
    { x: 0, y: 0 },
    { x: sw, y: 0 },
    { x: sw, y: sh },
    { x: 0, y: sh },
  ];
  const h = homography(src, dest);
  if (!h) {
    ctx.save();
    clipPoly(ctx, dest);
    const minX = Math.min(...dest.map((point) => point.x));
    const minY = Math.min(...dest.map((point) => point.y));
    const maxX = Math.max(...dest.map((point) => point.x));
    const maxY = Math.max(...dest.map((point) => point.y));
    ctx.drawImage(source, minX, minY, maxX - minX, maxY - minY);
    ctx.restore();
    return;
  }
  const divisions = 16;
  for (let j = 0; j < divisions; j++) {
    for (let i = 0; i < divisions; i++) {
      const x0 = (sw * i) / divisions;
      const x1 = (sw * (i + 1)) / divisions;
      const y0 = (sh * j) / divisions;
      const y1 = (sh * (j + 1)) / divisions;
      const p00 = applyHomography(h, x0, y0);
      const p10 = applyHomography(h, x1, y0);
      const p01 = applyHomography(h, x0, y1);
      const p11 = applyHomography(h, x1, y1);
      if (!p00 || !p10 || !p01 || !p11) continue;
      drawTri(ctx, source, x0, y0, x1, y0, x0, y1, p00, p10, p01);
      drawTri(ctx, source, x1, y0, x1, y1, x0, y1, p10, p11, p01);
    }
  }
}

function drawTri(
  ctx: CanvasRenderingContext2D,
  image: CanvasImageSource,
  sx0: number,
  sy0: number,
  sx1: number,
  sy1: number,
  sx2: number,
  sy2: number,
  d0: Point,
  d1: Point,
  d2: Point,
) {
  const affine = affineFromTriangles(sx0, sy0, sx1, sy1, sx2, sy2, d0, d1, d2);
  if (!affine) return;
  const clip = expandTriangle(d0, d1, d2, 0.8);
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(clip[0].x, clip[0].y);
  ctx.lineTo(clip[1].x, clip[1].y);
  ctx.lineTo(clip[2].x, clip[2].y);
  ctx.closePath();
  ctx.clip();
  ctx.setTransform(affine.a, affine.b, affine.c, affine.d, affine.e, affine.f);
  ctx.drawImage(image, 0, 0);
  ctx.restore();
}

function expandTriangle(a: Point, b: Point, c: Point, amount: number): [Point, Point, Point] {
  const cx = (a.x + b.x + c.x) / 3;
  const cy = (a.y + b.y + c.y) / 3;
  const push = (point: Point): Point => {
    const dx = point.x - cx;
    const dy = point.y - cy;
    const len = Math.hypot(dx, dy) || 1;
    return { x: point.x + (dx / len) * amount, y: point.y + (dy / len) * amount };
  };
  return [push(a), push(b), push(c)];
}

function strokeMiters(ctx: CanvasRenderingContext2D, outer: Point[], inner: Point[]) {
  ctx.save();
  ctx.strokeStyle = 'rgba(20, 12, 8, 0.28)';
  ctx.lineWidth = 1;
  for (let i = 0; i < 4; i++) {
    ctx.beginPath();
    ctx.moveTo(outer[i].x, outer[i].y);
    ctx.lineTo(inner[i].x, inner[i].y);
    ctx.stroke();
  }
  ctx.restore();
}

function strokePoly(ctx: CanvasRenderingContext2D, points: Point[], color: string, width: number) {
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length; i++) ctx.lineTo(points[i].x, points[i].y);
  ctx.closePath();
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}

function rectPoints(x: number, y: number, w: number, h: number): Point[] {
  return [
    { x, y },
    { x: x + w, y },
    { x: x + w, y: y + h },
    { x, y: y + h },
  ];
}

function clipPoly(ctx: CanvasRenderingContext2D, points: Point[]) {
  tracePoly(ctx, points);
  ctx.clip();
}

function tracePoly(ctx: CanvasRenderingContext2D, points: Point[]) {
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length; i++) ctx.lineTo(points[i].x, points[i].y);
  ctx.closePath();
}

function emptyLayout(dpr: number, viewW: number, viewH: number): StageLayout {
  return { mode: 'virtual', dpr, viewW, viewH, photoX: 0, photoY: 0, photoW: 0, photoH: 0 };
}

function mulberry32(seed: number) {
  let value = seed >>> 0;
  return () => {
    value = (value + 0x6d2b79f5) >>> 0;
    let t = Math.imul(value ^ (value >>> 15), 1 | value);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export { NO_FRAME_ID };
