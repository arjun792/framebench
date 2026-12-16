import { Capacitor, registerPlugin } from '@capacitor/core';
import { handleFinishFrame } from './frameModel';
import type { FrameFinish } from './finishClient';
import { sniffImage } from './sanitize';

const MODEL_PREFIX = 'https://generativelanguage.googleapis.com/v1beta/models/';

type DeviceKeyPlugin = {
  hasKey(): Promise<{ present: boolean }>;
  setKey(options: { value: string }): Promise<void>;
  clearKey(): Promise<void>;
  protect(options: { on: boolean }): Promise<void>;
  generate(options: { url: string; body: string }): Promise<{ status: number; body: string }>;
};

const DeviceKey = registerPlugin<DeviceKeyPlugin>('DeviceKey');

/** True only inside the installed phone app. The website does not have this bridge. */
export function isDeviceApp(): boolean {
  return Capacitor.isNativePlatform();
}

/** The phone may call only the image-model endpoint, and only over HTTPS. */
export function isDeviceGenerateUrl(url: string): boolean {
  if (!url.startsWith(MODEL_PREFIX)) return false;
  if (url.includes('..') || url.includes('\\') || url.includes('?') || url.includes('#') || url.includes('@')) {
    return false;
  }
  const rest = url.slice(MODEL_PREFIX.length);
  return /^[a-z0-9.-]+:generateContent$/.test(rest);
}

/** A Google AI Studio key shape. This does not accept or store any other secret. */
export function acceptableImageKey(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed.length < 39 || trimmed.length > 128) return false;
  return /^AIza[0-9A-Za-z_-]{35,}$/.test(trimmed);
}

export async function deviceHasImageKey(): Promise<boolean> {
  if (!isDeviceApp()) return false;
  try {
    const result = await DeviceKey.hasKey();
    return result.present === true;
  } catch {
    return false;
  }
}

export async function saveDeviceImageKey(value: string): Promise<boolean> {
  if (!isDeviceApp() || !acceptableImageKey(value)) return false;
  try {
    await DeviceKey.setKey({ value: value.trim() });
    return true;
  } catch {
    return false;
  }
}

export async function clearDeviceImageKey(): Promise<void> {
  if (!isDeviceApp()) return;
  try {
    await DeviceKey.clearKey();
  } catch {
    /* The field is already empty. */
  }
}

export async function protectDeviceKey(on: boolean): Promise<void> {
  if (!isDeviceApp()) return;
  try {
    await DeviceKey.protect({ on });
  } catch {
    /* Screenshots of the key field stay blocked only when the phone app allows it. */
  }
}

/** Erases the moulding background on the phone. The picture is not an argument. The key stays in the keystore. */
export async function eraseOnDevice(frame: Blob): Promise<FrameFinish> {
  if (!isDeviceApp()) return { ok: false, reason: 'unavailable' };
  if (!(await deviceHasImageKey())) return { ok: false, reason: 'unavailable' };
  const bytes = new Uint8Array(await frame.arrayBuffer());
  const result = await handleFinishFrame({
    bytes,
    widthIn: 0,
    heightIn: 0,
    apiKey: 'device-keystore',
    fetchImpl: deviceFetch,
    task: 'erase',
  });
  return finishFromResult(result);
}

/**
 * Makes a finished frame on the phone. The image key stays in the phone's keystore.
 * The customer picture is not an argument.
 */
export async function finishOnDevice(frame: Blob, artWidthIn: number, artHeightIn: number): Promise<FrameFinish> {
  if (!isDeviceApp()) return { ok: false, reason: 'unavailable' };
  if (!(await deviceHasImageKey())) return { ok: false, reason: 'unavailable' };
  const bytes = new Uint8Array(await frame.arrayBuffer());
  const result = await handleFinishFrame({
    bytes,
    widthIn: artWidthIn,
    heightIn: artHeightIn,
    apiKey: 'device-keystore',
    fetchImpl: deviceFetch,
  });
  return finishFromResult(result);
}

function finishFromResult(result: Awaited<ReturnType<typeof handleFinishFrame>>): FrameFinish {
  if (result.status === 503) return { ok: false, reason: 'unavailable' };
  if (result.status === 429) return { ok: false, reason: 'limited' };
  if (result.status !== 200) return { ok: false, reason: 'failed' };
  const kind = sniffImage(result.bytes);
  if (kind !== 'jpeg' && kind !== 'png' && kind !== 'webp') return { ok: false, reason: 'failed' };
  return { ok: true, bytes: result.bytes };
}

const deviceFetch: typeof fetch = async (input, init) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
  if (!isDeviceGenerateUrl(url)) throw new Error('rejected');
  const body = typeof init?.body === 'string' ? init.body : '';
  if (body.length === 0 || body.length > 8_000_000) throw new Error('rejected');
  const response = await DeviceKey.generate({ url, body });
  const status = Number.isInteger(response.status) ? response.status : 502;
  const text = typeof response.body === 'string' ? response.body : '';
  return new Response(text, {
    status,
    headers: { 'content-type': 'application/json' },
  });
};
