import { SAMPLE_FRAME_ID, SAMPLE_OPENING, SAMPLE_OUTER, SAMPLE_PICTURE_ID } from './presets';
import type { Point, StoredAsset } from './types';

export async function makeSamplePicture(): Promise<StoredAsset> {
  const canvas = document.createElement('canvas');
  canvas.width = 900;
  canvas.height = 1125;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('sample');
  paintLandscape(ctx, canvas.width, canvas.height);
  const blob = await canvasBlob(canvas);
  return {
    id: SAMPLE_PICTURE_ID,
    kind: 'picture',
    name: 'Sample print',
    blob,
    width: canvas.width,
    height: canvas.height,
    createdAt: 0,
  };
}

export async function makeSampleFramePhoto(): Promise<StoredAsset> {
  const canvas = document.createElement('canvas');
  canvas.width = 1100;
  canvas.height = 820;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('sample');
  paintFramePhoto(ctx, canvas.width, canvas.height);
  const blob = await canvasBlob(canvas);
  return {
    id: SAMPLE_FRAME_ID,
    kind: 'frame-photo',
    name: 'Sample frame photo',
    blob,
    width: canvas.width,
    height: canvas.height,
    createdAt: 0,
  };
}

function paintLandscape(ctx: CanvasRenderingContext2D, w: number, h: number) {
  const sky = ctx.createLinearGradient(0, 0, 0, h * 0.62);
  sky.addColorStop(0, '#e7b08a');
  sky.addColorStop(0.42, '#f2d2b4');
  sky.addColorStop(1, '#f7ecdf');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);

  ctx.fillStyle = '#f6e7c8';
  ctx.beginPath();
  ctx.arc(w * 0.72, h * 0.3, w * 0.075, 0, Math.PI * 2);
  ctx.fill();

  const hills = [
    { y: 0.56, color: '#d08968', amp: 0.035, phase: 0.4 },
    { y: 0.66, color: '#a45d4e', amp: 0.045, phase: 1.2 },
    { y: 0.78, color: '#6a403c', amp: 0.028, phase: 2.1 },
    { y: 0.9, color: '#2e2623', amp: 0.018, phase: 0.2 },
  ];
  for (const hill of hills) {
    ctx.beginPath();
    ctx.moveTo(0, h);
    for (let x = 0; x <= w; x += 6) {
      const wave = Math.sin(x * 0.008 + hill.phase) + Math.sin(x * 0.017 + hill.phase * 2) * 0.45;
      ctx.lineTo(x, h * hill.y + wave * h * hill.amp);
    }
    ctx.lineTo(w, h);
    ctx.closePath();
    ctx.fillStyle = hill.color;
    ctx.fill();
  }
}

function paintFramePhoto(ctx: CanvasRenderingContext2D, w: number, h: number) {
  ctx.fillStyle = '#d5cfc4';
  ctx.fillRect(0, 0, w, h);

  const outer = scaleQuad(SAMPLE_OUTER, w, h);
  const inner = scaleQuad(SAMPLE_OPENING, w, h);

  ctx.save();
  trace(ctx, outer);
  const grain = ctx.createLinearGradient(outer[0].x, outer[0].y, outer[2].x, outer[2].y);
  grain.addColorStop(0, '#8a5a34');
  grain.addColorStop(0.45, '#6b4226');
  grain.addColorStop(1, '#4e301c');
  ctx.fillStyle = grain;
  ctx.fill();
  ctx.restore();

  ctx.save();
  trace(ctx, inner);
  ctx.fillStyle = '#f6f1e8';
  ctx.fill();
  ctx.restore();

  ctx.beginPath();
  trace(ctx, inner);
  ctx.strokeStyle = '#2a1c12';
  ctx.lineWidth = 6;
  ctx.stroke();

  ctx.beginPath();
  trace(ctx, outer);
  ctx.strokeStyle = 'rgba(30, 18, 10, 0.45)';
  ctx.lineWidth = 8;
  ctx.stroke();
}

function scaleQuad(quad: { x: number; y: number }[], w: number, h: number): Point[] {
  return quad.map((point) => ({ x: point.x * w, y: point.y * h }));
}

function trace(ctx: CanvasRenderingContext2D, points: Point[]) {
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length; i++) ctx.lineTo(points[i].x, points[i].y);
  ctx.closePath();
}

function canvasBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('sample'))), 'image/jpeg', 0.92);
  });
}
