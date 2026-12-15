import { MAX_IMAGE_BYTES, MAX_IMAGE_EDGE, MAX_IMAGE_PIXELS } from './presets';
import { sanitizeName, sniffImage } from './sanitize';
import type { DetectResult } from './vision';
import { detectFrameOpening } from './vision';

export type DecodedImage = {
  blob: Blob;
  width: number;
  height: number;
  name: string;
};

export async function imageFromFile(file: File): Promise<DecodedImage> {
  if (file.size <= 0) throw new Error('empty');
  if (file.size > MAX_IMAGE_BYTES) throw new Error('too-large');
  const bytes = new Uint8Array(await file.arrayBuffer());
  return imageFromBytes(bytes, file.name);
}

export async function imageFromBytes(bytes: Uint8Array, rawName: string): Promise<DecodedImage> {
  if (bytes.byteLength > MAX_IMAGE_BYTES) throw new Error('too-large');
  const kind = sniffImage(bytes);
  if (kind === 'heic') throw new Error('heic');
  if (kind !== 'jpeg' && kind !== 'png' && kind !== 'webp' && kind !== 'gif') throw new Error('type');

  const blob = new Blob([Uint8Array.from(bytes)], { type: mimeFor(kind) });
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(blob);
  } catch {
    throw new Error('unreadable');
  }
  if (bitmap.width < 2 || bitmap.height < 2) {
    bitmap.close();
    throw new Error('unreadable');
  }
  if (bitmap.width * bitmap.height > MAX_IMAGE_PIXELS) {
    bitmap.close();
    throw new Error('too-large');
  }

  const scale = Math.min(1, MAX_IMAGE_EDGE / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    bitmap.close();
    throw new Error('unreadable');
  }
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();

  const encoded = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((result) => (result ? resolve(result) : reject(new Error('unreadable'))), 'image/jpeg', 0.92);
  });
  return { blob: encoded, width, height, name: sanitizeName(rawName) };
}

export function imageErrorMessage(code: unknown): string {
  const name = code instanceof Error ? code.message : '';
  if (name === 'too-large') return 'Use a photo under 15 MB and 40 megapixels.';
  if (name === 'heic') return 'That photo is HEIC. Export a JPEG from the camera, then add it here.';
  if (name === 'type') return 'Use a JPEG, PNG, or WebP photo.';
  if (name === 'empty') return 'That file was empty.';
  return 'Could not read that image.';
}

function mimeFor(kind: 'jpeg' | 'png' | 'webp' | 'gif'): string {
  if (kind === 'png') return 'image/png';
  if (kind === 'webp') return 'image/webp';
  if (kind === 'gif') return 'image/gif';
  return 'image/jpeg';
}

export async function detectOpening(blob: Blob): Promise<DetectResult> {
  const bitmap = await createImageBitmap(blob);
  const scale = Math.min(1, 480 / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(16, Math.round(bitmap.width * scale));
  const height = Math.max(16, Math.round(bitmap.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    bitmap.close();
    throw new Error('unreadable');
  }
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  const pixels = ctx.getImageData(0, 0, width, height).data;
  return detectFrameOpening(pixels, width, height);
}

export async function pixelsFromBlob(
  blob: Blob,
  maxSide = 160,
): Promise<{ data: Uint8ClampedArray; width: number; height: number }> {
  const bitmap = await createImageBitmap(blob);
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    bitmap.close();
    throw new Error('unreadable');
  }
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  const data = ctx.getImageData(0, 0, width, height).data;
  return { data, width, height };
}
