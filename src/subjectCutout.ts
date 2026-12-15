/**
 * Separates a frame sample from the paper, table, and handwriting behind it.
 * The cutout runs in the browser. The customer picture is never passed here.
 */

const MODEL_EDGE = 320;
const KEEP_AT = 80;

type OrtSession = {
  run: (feeds: Record<string, unknown>) => Promise<Record<string, { data: Float32Array }>>;
  inputNames: readonly string[];
  outputNames: readonly string[];
};

type OrtModule = {
  env: { wasm: { numThreads: number; wasmPaths: { wasm: string; mjs: string } } };
  InferenceSession: {
    create: (url: string, options: { executionProviders: string[] }) => Promise<OrtSession>;
  };
  Tensor: new (type: 'float32', data: Float32Array, dims: number[]) => unknown;
};

let loading: Promise<OrtSession | null> | null = null;

export function hardenSubject(alpha: Uint8Array, width: number, height: number): Uint8Array | null {
  if (width < 2 || height < 2 || alpha.length < width * height) return null;
  const mask = new Uint8Array(width * height);
  let count = 0;
  for (let i = 0; i < mask.length; i++) {
    if (alpha[i] >= KEEP_AT) {
      mask[i] = 1;
      count += 1;
    }
  }
  const area = width * height;
  if (count < area * 0.01 || count > area * 0.92) return null;
  const kept = largestComponent(mask, width, height);
  if (!kept) return null;
  fillHoles(kept, width, height);
  return kept;
}

export async function eraseSubjectBackground(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
): Promise<{ width: number; height: number; data: Uint8ClampedArray } | null> {
  if (typeof window === 'undefined' || width < 2 || height < 2) return null;
  try {
    const session = await modelSession();
    if (!session) return null;
    const input = normalizeSquare(downscaleForModel(pixels, width, height));
    const tensor = new (await tensorCtor())('float32', input, [1, 3, MODEL_EDGE, MODEL_EDGE]);
    const feeds: Record<string, unknown> = { [session.inputNames[0]]: tensor };
    const outputs = await session.run(feeds);
    const first = outputs[session.outputNames[0]];
    if (!first || first.data.length < MODEL_EDGE * MODEL_EDGE) return null;
    const alpha = upscaleMask(first.data, width, height);
    const mask = hardenSubject(alpha, width, height);
    if (!mask) return null;
    return cropToMask(pixels, width, height, mask);
  } catch {
    return null;
  }
}

async function tensorCtor(): Promise<OrtModule['Tensor']> {
  const ort = (await import('onnxruntime-web/wasm')) as OrtModule;
  return ort.Tensor;
}

async function modelSession(): Promise<OrtSession | null> {
  if (!loading) loading = openSession();
  const session = await loading;
  if (!session) loading = null;
  return session;
}

async function openSession(): Promise<OrtSession | null> {
  try {
    const ort = (await import('onnxruntime-web/wasm')) as OrtModule;
    const origin = window.location.origin;
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.wasmPaths = {
      wasm: new URL('/ort/ort-wasm-simd-threaded.wasm', origin).href,
      mjs: new URL('/ort/ort-wasm-simd-threaded.mjs', origin).href,
    };
    return await ort.InferenceSession.create(new URL('/models/u2netp.onnx', origin).href, {
      executionProviders: ['wasm'],
    });
  } catch {
    return null;
  }
}

function downscaleForModel(pixels: Uint8ClampedArray, width: number, height: number): Uint8ClampedArray {
  const src = document.createElement('canvas');
  src.width = width;
  src.height = height;
  const source = src.getContext('2d');
  if (!source) throw new Error('unreadable');
  source.putImageData(new ImageData(new Uint8ClampedArray(pixels), width, height), 0, 0);
  const dst = document.createElement('canvas');
  dst.width = MODEL_EDGE;
  dst.height = MODEL_EDGE;
  const ctx = dst.getContext('2d');
  if (!ctx) throw new Error('unreadable');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, MODEL_EDGE, MODEL_EDGE);
  return ctx.getImageData(0, 0, MODEL_EDGE, MODEL_EDGE).data;
}

function normalizeSquare(pixels: Uint8ClampedArray): Float32Array {
  const out = new Float32Array(3 * MODEL_EDGE * MODEL_EDGE);
  const mean = [0.485, 0.456, 0.406];
  const std = [0.229, 0.224, 0.225];
  const count = MODEL_EDGE * MODEL_EDGE;
  for (let i = 0; i < count; i++) {
    for (let channel = 0; channel < 3; channel++) {
      out[channel * count + i] = (pixels[i * 4 + channel] / 255 - mean[channel]) / std[channel];
    }
  }
  return out;
}

function upscaleMask(mask: Float32Array, width: number, height: number): Uint8Array {
  const out = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const fy = ((y + 0.5) * MODEL_EDGE) / height - 0.5;
    const y0 = clampIndex(Math.floor(fy), MODEL_EDGE);
    const y1 = clampIndex(y0 + 1, MODEL_EDGE);
    const ty = clampUnit(fy - Math.floor(fy));
    for (let x = 0; x < width; x++) {
      const fx = ((x + 0.5) * MODEL_EDGE) / width - 0.5;
      const x0 = clampIndex(Math.floor(fx), MODEL_EDGE);
      const x1 = clampIndex(x0 + 1, MODEL_EDGE);
      const tx = clampUnit(fx - Math.floor(fx));
      const value =
        mask[y0 * MODEL_EDGE + x0] * (1 - tx) * (1 - ty) +
        mask[y0 * MODEL_EDGE + x1] * tx * (1 - ty) +
        mask[y1 * MODEL_EDGE + x0] * (1 - tx) * ty +
        mask[y1 * MODEL_EDGE + x1] * tx * ty;
      out[y * width + x] = Math.max(0, Math.min(255, Math.round(value * 255)));
    }
  }
  return out;
}

function clampIndex(value: number, limit: number): number {
  if (value < 0) return 0;
  if (value >= limit) return limit - 1;
  return value;
}

function clampUnit(value: number): number {
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}

function largestComponent(mask: Uint8Array, width: number, height: number): Uint8Array | null {
  const seen = new Uint8Array(mask.length);
  const stack: number[] = [];
  let bestStart = -1;
  let bestCount = 0;
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || seen[start]) continue;
    let count = 0;
    seen[start] = 1;
    stack.push(start);
    while (stack.length > 0) {
      const index = stack.pop() as number;
      count += 1;
      const x = index % width;
      const y = (index - x) / width;
      const push = (nx: number, ny: number) => {
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) return;
        const next = ny * width + nx;
        if (seen[next] || !mask[next]) return;
        seen[next] = 1;
        stack.push(next);
      };
      push(x - 1, y);
      push(x + 1, y);
      push(x, y - 1);
      push(x, y + 1);
    }
    if (count > bestCount) {
      bestCount = count;
      bestStart = start;
    }
  }
  if (bestStart < 0 || bestCount < width * height * 0.01) return null;
  const kept = new Uint8Array(mask.length);
  stack.push(bestStart);
  kept[bestStart] = 1;
  while (stack.length > 0) {
    const index = stack.pop() as number;
    const x = index % width;
    const y = (index - x) / width;
    const push = (nx: number, ny: number) => {
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) return;
      const next = ny * width + nx;
      if (kept[next] || !mask[next]) return;
      kept[next] = 1;
      stack.push(next);
    };
    push(x - 1, y);
    push(x + 1, y);
    push(x, y - 1);
    push(x, y + 1);
  }
  return kept;
}

function fillHoles(mask: Uint8Array, width: number, height: number): void {
  const outside = new Uint8Array(mask.length);
  const stack: number[] = [];
  const push = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const index = y * width + x;
    if (outside[index] || mask[index]) return;
    outside[index] = 1;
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
  for (let i = 0; i < mask.length; i++) if (!mask[i] && !outside[i]) mask[i] = 1;
}

function cropToMask(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  mask: Uint8Array,
): { width: number; height: number; data: Uint8ClampedArray } {
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!mask[y * width + x]) continue;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
  }
  if (maxX < minX || maxY < minY) return { width, height, data: pixels };
  const outW = maxX - minX + 1;
  const outH = maxY - minY + 1;
  const data = new Uint8ClampedArray(outW * outH * 4);
  for (let y = 0; y < outH; y++) {
    for (let x = 0; x < outW; x++) {
      const from = ((y + minY) * width + (x + minX)) * 4;
      const to = (y * outW + x) * 4;
      data[to] = pixels[from];
      data[to + 1] = pixels[from + 1];
      data[to + 2] = pixels[from + 2];
      data[to + 3] = mask[(y + minY) * width + (x + minX)] ? 255 : 0;
    }
  }
  return { width: outW, height: outH, data };
}
