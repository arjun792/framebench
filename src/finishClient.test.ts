import { describe, expect, it } from 'vitest';
import { postEraseSample, postFrameSample } from './finishClient';

const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const picture = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x11]);

describe('postFrameSample', () => {
  it('posts the frame bytes alone', async () => {
    const frame = new Blob([jpeg], { type: 'image/jpeg' });
    let body = new Uint8Array();
    let header = '';
    const result = await postFrameSample(frame, 8, 10, async (url, init) => {
      expect(String(url)).toBe('/api/finish-frame');
      expect(init?.method).toBe('POST');
      header = new Headers(init?.headers).get('x-frame-desk') ?? '';
      body = new Uint8Array(await new Response(init?.body).arrayBuffer());
      return new Response(jpeg, { status: 200, headers: { 'content-type': 'image/jpeg' } });
    });
    expect(result.ok).toBe(true);
    expect(body).toEqual(jpeg);
    expect(body).not.toEqual(picture);
    expect(header).toBe('finish');
    expect(JSON.stringify(body)).not.toContain('customer');
  });

  it('posts only the moulding when erasing its background', async () => {
    const frame = new Blob([jpeg], { type: 'image/jpeg' });
    let header = '';
    let body = new Uint8Array();
    const result = await postEraseSample(frame, async (url, init) => {
      expect(String(url)).toBe('/api/finish-frame');
      header = new Headers(init?.headers).get('x-frame-desk') ?? '';
      body = new Uint8Array(await new Response(init?.body).arrayBuffer());
      expect(new Headers(init?.headers).get('x-opening-width')).toBeNull();
      return new Response(jpeg, { status: 200, headers: { 'content-type': 'image/jpeg' } });
    });
    expect(result.ok).toBe(true);
    expect(header).toBe('erase');
    expect(body).toEqual(jpeg);
    expect(body).not.toEqual(picture);
  });

  it('reports a missing key without treating the body as a frame', async () => {
    const frame = new Blob([jpeg], { type: 'image/jpeg' });
    const result = await postFrameSample(frame, 8, 10, async () =>
      Response.json({ error: 'unavailable' }, { status: 503 }),
    );
    expect(result).toEqual({ ok: false, reason: 'unavailable' });
  });
});
