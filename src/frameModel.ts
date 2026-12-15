import { sniffImage } from './sanitize';

/** Original Nano Banana, then the newer image models. A 404 tries the next id. */
export const FRAME_MODELS = [
  'gemini-2.5-flash-image',
  'gemini-nano-banana-3',
  'gemini-3.1-flash-image',
] as const;

const GOOGLE_HOST = 'https://generativelanguage.googleapis.com';
const MAX_SAMPLE_BYTES = 6 * 1024 * 1024;
const MAX_RESULT_BYTES = 12 * 1024 * 1024;
const WINDOW_MS = 60_000;
const MAX_CALLS = 8;

const hits: number[] = [];

export type FinishError = 'unavailable' | 'rejected' | 'failed' | 'limited';

export type FinishResult =
  | { status: 200; bytes: Uint8Array; mime: string }
  | { status: 400 | 413 | 429 | 502 | 503; error: FinishError };

export function clearFinishLimit(): void {
  hits.length = 0;
}

/**
 * The model sees only the frame sample. It erases the backdrop and leaves the moulding.
 * It does not build a new frame and it never sees the customer picture.
 */
export function erasePrompt(): string {
  return (
    'Remove the background from this photo of picture-frame moulding. ' +
    'Keep only the moulding: the same wood, the same colour, the same shape, and the same fillet. ' +
    'Do not redraw it, do not stretch it, and do not invent a new frame. ' +
    'Do not add a picture, text, a logo, a shadow, or a room. ' +
    'Put the moulding on a flat background of pure magenta, exactly #FF00FF, with no gradient. ' +
    'If the photo is a whole frame, keep the frame and fill the opening with that same pure magenta.'
  );
}

export function geminiEraseRequest(image: Uint8Array, mime: string) {
  return {
    contents: [
      {
        role: 'user',
        parts: [
          { text: erasePrompt() },
          { inline_data: { mime_type: mime, data: bytesToBase64(image) } },
        ],
      },
    ],
    generationConfig: { responseModalities: ['IMAGE'] },
  };
}

/**
 * The model sees only the frame sample, even when that sample is a short glimpse.
 * It returns one clean finished frame. The customer picture is fitted here.
 */
export function finishPrompt(widthIn: number, heightIn: number): string {
  const opening = openingInches(widthIn, heightIn);
  const size = opening
    ? ` The opening should suit a picture that is ${opening.width} inches wide and ${opening.height} inches tall. Do not draw that picture.`
    : ' Do not draw a picture.';
  return (
    'The attached photo is only a glimpse of picture-frame moulding, such as a corner or a short length. ' +
    'Build one finished rectangular picture frame, photographed straight from the front, the way a framing shop shows a clean sample. ' +
    'Use that exact moulding: the same wood, the same colour, and the same thin inner fillet. ' +
    'The moulding is continuous and even on all four sides, like a real length of wood, not a repeated stamp and not a distorted join. ' +
    'Each corner is a closed 45-degree mitre. The fillet turns the corner and meets with no gap and no overlap. ' +
    'The frame fills the image. Outside the frame is plain white. The opening is empty and a flat warm off-white. ' +
    'No artwork, no text, no logo, no gray panels, no drop shadow, and no second frame.' +
    size
  );
}

export function openingInches(widthIn: number, heightIn: number): { width: string; height: string } | null {
  if (!Number.isFinite(widthIn) || !Number.isFinite(heightIn)) return null;
  if (widthIn < 0.25 || heightIn < 0.25 || widthIn > 80 || heightIn > 80) return null;
  return { width: inches(widthIn), height: inches(heightIn) };
}

export function geminiFinishRequest(image: Uint8Array, mime: string, widthIn: number, heightIn: number) {
  return {
    contents: [
      {
        role: 'user',
        parts: [
          { text: finishPrompt(widthIn, heightIn) },
          { inline_data: { mime_type: mime, data: bytesToBase64(image) } },
        ],
      },
    ],
    generationConfig: { responseModalities: ['IMAGE'] },
  };
}

/** Custom header blocks a cross-site form post. The route does not allow other origins. */
export function finishRequestGate(header: string | null): 'ok' | 'rejected' {
  return header === 'finish' || header === 'erase' ? 'ok' : 'rejected';
}

/** Same-site writes only. A missing fetch-site header still needs a real Origin. */
export function finishSite(site: string | null, origin: string | null): 'ok' | 'rejected' {
  if (site === 'same-origin' || site === 'none') return 'ok';
  if (site) return 'rejected';
  if (!origin || origin === 'null') return 'rejected';
  return 'ok';
}

export function imageFromModelPayload(payload: unknown): { bytes: Uint8Array; mime: string } | null {
  const parts = collectParts(payload);
  for (const part of parts) {
    const inline = inlineBlock(part);
    if (!inline) continue;
    const decoded = decodeBase64(inline.data);
    if (!decoded || decoded.byteLength === 0 || decoded.byteLength > MAX_RESULT_BYTES) continue;
    const kind = sniffImage(decoded);
    if (kind !== 'jpeg' && kind !== 'png' && kind !== 'webp') continue;
    return { bytes: decoded, mime: mimeFor(kind) };
  }
  return null;
}

export async function handleFinishFrame(input: {
  bytes: Uint8Array;
  widthIn: number;
  heightIn: number;
  apiKey: string | undefined;
  fetchImpl?: typeof fetch;
  now?: number;
  task?: 'finish' | 'erase';
}): Promise<FinishResult> {
  if (input.bytes.byteLength === 0 || input.bytes.byteLength > MAX_SAMPLE_BYTES) {
    return { status: 413, error: 'rejected' };
  }
  const kind = sniffImage(input.bytes);
  if (kind !== 'jpeg' && kind !== 'png' && kind !== 'webp') {
    return { status: 400, error: 'rejected' };
  }
  const apiKey = input.apiKey?.trim() ?? '';
  if (!apiKey) return { status: 503, error: 'unavailable' };
  if (!allowCall(input.now ?? Date.now())) return { status: 429, error: 'limited' };

  const request =
    input.task === 'erase'
      ? geminiEraseRequest(input.bytes, mimeFor(kind))
      : geminiFinishRequest(input.bytes, mimeFor(kind), input.widthIn, input.heightIn);
  const body = JSON.stringify(request);
  const fetchImpl = input.fetchImpl ?? fetch;
  let sawMissing = false;

  for (const model of FRAME_MODELS) {
    const url = `${GOOGLE_HOST}/v1beta/models/${model}:generateContent`;
    let response: Response;
    try {
      response = await fetchImpl(url, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(45_000),
        headers: {
          'content-type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body,
      });
    } catch {
      return { status: 502, error: 'failed' };
    }
    if (response.status === 404) {
      sawMissing = true;
      await response.body?.cancel().catch(() => undefined);
      continue;
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      return { status: 502, error: 'failed' };
    }
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      return { status: 502, error: 'failed' };
    }
    const image = imageFromModelPayload(payload);
    if (!image) return { status: 502, error: 'failed' };
    return { status: 200, bytes: image.bytes, mime: image.mime };
  }

  return sawMissing ? { status: 502, error: 'failed' } : { status: 502, error: 'failed' };
}

function allowCall(now: number): boolean {
  const cutoff = now - WINDOW_MS;
  while (hits.length > 0 && hits[0] < cutoff) hits.shift();
  if (hits.length >= MAX_CALLS) return false;
  hits.push(now);
  return true;
}

function inches(value: number): string {
  const rounded = Math.round(value * 8) / 8;
  return Number.isInteger(rounded) ? String(rounded) : String(rounded);
}

function mimeFor(kind: 'jpeg' | 'png' | 'webp'): string {
  if (kind === 'jpeg') return 'image/jpeg';
  if (kind === 'png') return 'image/png';
  return 'image/webp';
}

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') return Buffer.from(bytes).toString('base64');
  let binary = '';
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    const slice = bytes.subarray(index, index + chunk);
    let part = '';
    for (let cursor = 0; cursor < slice.length; cursor += 1) part += String.fromCharCode(slice[cursor]);
    binary += part;
  }
  return btoa(binary);
}

function decodeBase64(data: string): Uint8Array | null {
  if (data.length === 0 || data.length > 18_000_000) return null;
  if (!/^[A-Za-z0-9+/=\s]+$/.test(data)) return null;
  const compact = data.replace(/\s/g, '');
  try {
    if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(compact, 'base64'));
    const binary = atob(compact);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return bytes;
  } catch {
    return null;
  }
}

function collectParts(payload: unknown): Record<string, unknown>[] {
  if (!payload || typeof payload !== 'object') return [];
  const root = payload as Record<string, unknown>;
  const found: Record<string, unknown>[] = [];
  const candidates = root.candidates;
  if (Array.isArray(candidates)) {
    for (const candidate of candidates) {
      if (!candidate || typeof candidate !== 'object') continue;
      const content = (candidate as Record<string, unknown>).content;
      if (!content || typeof content !== 'object') continue;
      const parts = (content as Record<string, unknown>).parts;
      if (!Array.isArray(parts)) continue;
      for (const part of parts) {
        if (part && typeof part === 'object') found.push(part as Record<string, unknown>);
      }
    }
  }
  const output = root.output_image ?? root.outputImage;
  if (output && typeof output === 'object') found.push(output as Record<string, unknown>);
  return found;
}

function inlineBlock(part: Record<string, unknown>): { data: string } | null {
  const inline = part.inlineData ?? part.inline_data ?? part;
  if (!inline || typeof inline !== 'object') return null;
  const block = inline as Record<string, unknown>;
  const data = block.data;
  if (typeof data !== 'string' || data.length === 0) return null;
  return { data };
}
