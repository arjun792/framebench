import { sniffImage } from './sanitize';

export type FrameFinish =
  | { ok: true; bytes: Uint8Array }
  | { ok: false; reason: 'unavailable' | 'failed' | 'limited' };

/**
 * Sends the frame sample only. The customer picture is never an argument.
 * The server reads the image key. This browser does not.
 */
export async function postFrameSample(
  frame: Blob,
  artWidthIn: number,
  artHeightIn: number,
  fetchImpl: typeof fetch = fetch,
): Promise<FrameFinish> {
  const width = Number.isFinite(artWidthIn) ? artWidthIn : 0;
  const height = Number.isFinite(artHeightIn) ? artHeightIn : 0;
  try {
    const response = await fetchImpl('/api/finish-frame', {
      method: 'POST',
      headers: {
        'content-type': 'application/octet-stream',
        'x-frame-desk': 'finish',
        'x-opening-width': String(width),
        'x-opening-height': String(height),
      },
      body: await frame.arrayBuffer(),
    });
    return await readFinish(response);
  } catch {
    return { ok: false, reason: 'failed' };
  }
}

/** Sends the moulding sample so Gemini can erase its background. The picture is not an argument. */
export async function postEraseSample(frame: Blob, fetchImpl: typeof fetch = fetch): Promise<FrameFinish> {
  try {
    const response = await fetchImpl('/api/finish-frame', {
      method: 'POST',
      headers: {
        'content-type': 'application/octet-stream',
        'x-frame-desk': 'erase',
      },
      body: await frame.arrayBuffer(),
    });
    return await readFinish(response);
  } catch {
    return { ok: false, reason: 'failed' };
  }
}

async function readFinish(response: Response): Promise<FrameFinish> {
  if (response.status === 503) return { ok: false, reason: 'unavailable' };
  if (response.status === 429) return { ok: false, reason: 'limited' };
  if (!response.ok) return { ok: false, reason: 'failed' };
  const bytes = new Uint8Array(await response.arrayBuffer());
  const kind = sniffImage(bytes);
  if (kind !== 'jpeg' && kind !== 'png' && kind !== 'webp') return { ok: false, reason: 'failed' };
  return { ok: true, bytes };
}
