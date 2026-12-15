import { MAX_IMAGE_BYTES, MAX_IMAGE_EDGE, MAX_IMAGE_PIXELS } from './presets';
import { classifyAndExtract, isolateMoulding, removeSampleBackground, stretchesAsTexture } from './sampleFrame';
import { eraseSubjectBackground } from './subjectCutout';
import type { FrameColors } from './sampleFrame';
import { sanitizeColor, sanitizeName, sniffImage } from './sanitize';
import type { Quad } from './types';
import type { DetectResult } from './vision';
import { detectFrameOpening } from './vision';

export type FrameSampleRead = {
  mode: 'opening' | 'corner' | 'texture' | 'unreadable';
  quad: Quad | null;
  confidence: number;
  arms: number;
  texture: ImageBitmap | null;
};

export type DecodedImage = {
  blob: Blob;
  width: number;
  height: number;
  name: string;
};

/** Stores the moulding Gemini returned, with the magenta backdrop cleared. */
export async function pngFromErased(bytes: Uint8Array, rawName: string): Promise<DecodedImage | null> {
  if (bytes.byteLength > MAX_IMAGE_BYTES) throw new Error('too-large');
  const kind = sniffImage(bytes);
  if (kind !== 'jpeg' && kind !== 'png' && kind !== 'webp') return null;
  const blob = new Blob([Uint8Array.from(bytes)], { type: mimeFor(kind) });
  const bitmap = await createImageBitmap(blob);
  try {
    if (bitmap.width < 2 || bitmap.height < 2) return null;
    if (bitmap.width * bitmap.height > MAX_IMAGE_PIXELS) throw new Error('too-large');
    const scale = Math.min(1, MAX_IMAGE_EDGE / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(bitmap, 0, 0, width, height);
    const source = ctx.getImageData(0, 0, width, height);
    const cut = isolateMoulding(source.data, width, height);
    if (!cut) return null;
    canvas.width = cut.width;
    canvas.height = cut.height;
    const next = canvas.getContext('2d');
    if (!next) return null;
    next.putImageData(new ImageData(new Uint8ClampedArray(cut.data), cut.width, cut.height), 0, 0);
    const encoded = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((result) => (result ? resolve(result) : reject(new Error('unreadable'))), 'image/png');
    });
    return { blob: encoded, width: cut.width, height: cut.height, name: sanitizeName(rawName) };
  } finally {
    bitmap.close();
  }
}

/** Clears the sample backdrop and stores the moulding as a PNG. */
export async function mouldingSamplePng(bytes: Uint8Array, rawName: string): Promise<DecodedImage> {
  if (bytes.byteLength > MAX_IMAGE_BYTES) throw new Error('too-large');
  const kind = sniffImage(bytes);
  if (kind === 'heic') throw new Error('heic');
  if (kind !== 'jpeg' && kind !== 'png' && kind !== 'webp' && kind !== 'gif') throw new Error('type');
  const blob = new Blob([Uint8Array.from(bytes)], { type: mimeFor(kind) });
  const bitmap = await createImageBitmap(blob);
  try {
    if (bitmap.width < 2 || bitmap.height < 2) throw new Error('unreadable');
    if (bitmap.width * bitmap.height > MAX_IMAGE_PIXELS) throw new Error('too-large');
    const scale = Math.min(1, MAX_IMAGE_EDGE / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('unreadable');
    ctx.drawImage(bitmap, 0, 0, width, height);
    const source = ctx.getImageData(0, 0, width, height);
    const cut =
      (await eraseSubjectBackground(source.data, width, height)) ??
      removeSampleBackground(source.data, width, height);
    canvas.width = cut.width;
    canvas.height = cut.height;
    const next = canvas.getContext('2d');
    if (!next) throw new Error('unreadable');
    const copy = new Uint8ClampedArray(cut.data);
    next.putImageData(new ImageData(copy, cut.width, cut.height), 0, 0);
    const encoded = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((result) => (result ? resolve(result) : reject(new Error('unreadable'))), 'image/png');
    });
    return { blob: encoded, width: cut.width, height: cut.height, name: sanitizeName(rawName) };
  } finally {
    bitmap.close();
  }
}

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

export async function readFrameSample(blob: Blob): Promise<FrameSampleRead> {
  const bitmap = await createImageBitmap(blob);
  try {
    const scale = Math.min(1, 640 / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(16, Math.round(bitmap.width * scale));
    const height = Math.max(16, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('unreadable');
    ctx.drawImage(bitmap, 0, 0, width, height);
    const pixels = ctx.getImageData(0, 0, width, height);
    const read = classifyAndExtract(pixels.data, width, height);
    if (read.mode === 'unreadable') {
      return { mode: 'unreadable', quad: null, confidence: 0, arms: 0, texture: null };
    }
    if (read.mode === 'texture' && stretchesAsTexture(bitmap.width, bitmap.height)) {
      const texture = await createImageBitmap(bitmap);
      return { mode: 'texture', quad: read.quad, confidence: read.confidence, arms: 0, texture };
    }
    if (read.mode === 'texture') {
      const texture = await textureFromRead(read.strip, read.colors);
      if (!texture) return { mode: 'unreadable', quad: null, confidence: 0, arms: 0, texture: null };
      return { mode: 'corner', quad: read.quad, confidence: read.confidence, arms: 0, texture };
    }
    const texture = await textureFromRead(read.strip, read.colors);
    return {
      mode: read.mode,
      quad: read.quad,
      confidence: read.confidence,
      arms: read.arms,
      texture,
    };
  } finally {
    bitmap.close();
  }
}

async function textureFromRead(
  strip: { width: number; height: number; data: Uint8ClampedArray } | null,
  colors: FrameColors | null,
): Promise<ImageBitmap | null> {
  if (strip && strip.width >= 8 && strip.height >= 8 && strip.data.length === strip.width * strip.height * 4) {
    const canvas = document.createElement('canvas');
    canvas.width = strip.width;
    canvas.height = strip.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return colors ? createImageBitmap(paintFallback(colors)) : null;
    const copy = new Uint8ClampedArray(strip.data.length);
    copy.set(strip.data);
    ctx.putImageData(new ImageData(copy, strip.width, strip.height), 0, 0);
    return createImageBitmap(canvas);
  }
  if (!colors) return null;
  return createImageBitmap(paintFallback(colors));
}

function paintFallback(colors: FrameColors): HTMLCanvasElement {
  const face = sanitizeColor(colors.face, '#6d4328');
  const edge = sanitizeColor(colors.edge, '#3a2416');
  const highlight = sanitizeColor(colors.highlight, '#c4a15a');
  const sight = sanitizeColor(colors.sight, '#24160e');
  const canvas = document.createElement('canvas');
  canvas.width = 180;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;
  const gradient = ctx.createLinearGradient(0, 0, 0, 64);
  gradient.addColorStop(0, edge);
  gradient.addColorStop(0.16, highlight);
  gradient.addColorStop(0.36, face);
  gradient.addColorStop(0.74, face);
  gradient.addColorStop(0.9, highlight);
  gradient.addColorStop(1, sight);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 180, 64);
  return canvas;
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
