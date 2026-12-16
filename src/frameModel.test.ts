import { describe, expect, it } from 'vitest';
import {
  FRAME_MODELS,
  clearFinishLimit,
  erasePrompt,
  finishPrompt,
  finishRequestGate,
  finishSite,
  geminiEraseRequest,
  geminiFinishRequest,
  handleFinishFrame,
  imageFromModelPayload,
} from './frameModel';

const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
const picture = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xff, 0x01]);

function pngPayload(camel: boolean) {
  const data = Buffer.from(png).toString('base64');
  const part = camel
    ? { inlineData: { mimeType: 'image/png', data } }
    : { inline_data: { mime_type: 'image/png', data } };
  return { candidates: [{ content: { parts: [{ text: 'done' }, part] } }] };
}

describe('frame model request', () => {
  it('sends the moulding sample once and never a second picture', () => {
    const body = geminiFinishRequest(jpeg, 'image/jpeg', 8, 10);
    const parts = body.contents[0].parts;
    expect(parts).toHaveLength(2);
    expect(parts[1]).toEqual({
      inline_data: { mime_type: 'image/jpeg', data: Buffer.from(jpeg).toString('base64') },
    });
    const encoded = JSON.stringify(body);
    expect(encoded).not.toContain(Buffer.from(picture).toString('base64'));
    expect(encoded).not.toContain('filename');
    expect(body.generationConfig.responseModalities).toEqual(['IMAGE']);
  });

  it('asks for a clean finished frame and includes only validated inches', () => {
    const prompt = finishPrompt(8, 10);
    expect(prompt).toContain('Do not draw that picture');
    expect(prompt).toContain('glimpse');
    expect(prompt).toContain('closed 45-degree mitre');
    expect(prompt).toContain('8 inches wide and 10 inches tall');
    expect(finishPrompt(Number.NaN, 10)).not.toContain('inches wide');
    expect(finishPrompt(0, 10)).not.toContain('inches wide');
    expect(finishPrompt(8, 200)).not.toContain('inches wide');
  });

  it('reads both response casings and ignores a non-image part', () => {
    const camel = imageFromModelPayload(pngPayload(true));
    const snake = imageFromModelPayload(pngPayload(false));
    expect(camel?.mime).toBe('image/png');
    expect(snake?.bytes).toEqual(png);
    expect(imageFromModelPayload({ candidates: [{ content: { parts: [{ text: 'no image' }] } }] })).toBeNull();
  });

  it('rejects a request without the shop header', () => {
    expect(finishRequestGate(null)).toBe('rejected');
    expect(finishRequestGate('finish')).toBe('ok');
    expect(finishRequestGate('erase')).toBe('ok');
    expect(finishRequestGate('other')).toBe('rejected');
  });

  it('asks Gemini to erase the backdrop and sends the moulding once', () => {
    const prompt = erasePrompt();
    expect(prompt).toContain('#FF00FF');
    expect(prompt).toContain('Do not add a picture');
    expect(prompt).not.toContain('inches');
    const body = geminiEraseRequest(jpeg, 'image/jpeg');
    expect(body.contents[0].parts).toHaveLength(2);
    expect(body.contents[0].parts[1]).toEqual({
      inline_data: { mime_type: 'image/jpeg', data: Buffer.from(jpeg).toString('base64') },
    });
    expect(JSON.stringify(body)).not.toContain(Buffer.from(picture).toString('base64'));
    expect(body.generationConfig.responseModalities).toEqual(['IMAGE']);
  });

  it('accepts same-site calls and refuses a cross-site fetch', () => {
    expect(finishSite('same-origin', 'http://127.0.0.1:4173')).toBe('ok');
    expect(finishSite('none', null)).toBe('ok');
    expect(finishSite('cross-site', 'https://evil.example')).toBe('rejected');
    expect(finishSite(null, null)).toBe('rejected');
    expect(finishSite(null, 'null')).toBe('rejected');
    expect(finishSite(null, 'http://127.0.0.1:4173')).toBe('ok');
  });
});

describe('handleFinishFrame', () => {
  it('does not call Google when the key is missing', async () => {
    clearFinishLimit();
    let called = 0;
    const result = await handleFinishFrame({
      bytes: jpeg,
      widthIn: 8,
      heightIn: 10,
      apiKey: '   ',
      fetchImpl: async () => {
        called += 1;
        return new Response('no', { status: 500 });
      },
    });
    expect(result).toEqual({ status: 503, error: 'unavailable' });
    expect(called).toBe(0);
  });

  it('sends an erase request when the task is to remove the background', async () => {
    clearFinishLimit();
    let sent = '';
    const result = await handleFinishFrame({
      bytes: jpeg,
      widthIn: 8,
      heightIn: 10,
      apiKey: 'test-key-not-real',
      task: 'erase',
      fetchImpl: async (_url, init) => {
        sent = String(init?.body);
        return Response.json(pngPayload(true));
      },
    });
    expect(result.status).toBe(200);
    expect(sent).toContain('#FF00FF');
    expect(sent).toContain('Do not add a picture');
    expect(sent).not.toContain('8 inches');
    expect(sent).not.toContain(Buffer.from(picture).toString('base64'));
  });

  it('posts the sample to the fixed host with the key in a header', async () => {
    clearFinishLimit();
    const key = 'test-key-not-real';
    let seenUrl = '';
    let seenKey = '';
    let redirect = '';
    const result = await handleFinishFrame({
      bytes: jpeg,
      widthIn: 8,
      heightIn: 10,
      apiKey: key,
      fetchImpl: async (url, init) => {
        seenUrl = String(url);
        const headers = new Headers(init?.headers);
        seenKey = headers.get('x-goog-api-key') ?? '';
        redirect = init?.redirect ?? '';
        const sent = JSON.parse(String(init?.body)) as { contents: { parts: unknown[] }[] };
        expect(sent.contents[0].parts).toHaveLength(2);
        expect(JSON.stringify(sent)).not.toContain(Buffer.from(picture).toString('base64'));
        return Response.json(pngPayload(true));
      },
    });
    expect(result.status).toBe(200);
    if (result.status === 200) expect(result.bytes).toEqual(png);
    expect(seenUrl).toBe(
      `https://generativelanguage.googleapis.com/v1beta/models/${FRAME_MODELS[0]}:generateContent`,
    );
    expect(seenUrl).not.toContain(key);
    expect(seenKey).toBe(key);
    expect(redirect).toBe('error');
  });

  it('tries the next model only when the first is missing', async () => {
    clearFinishLimit();
    const urls: string[] = [];
    const result = await handleFinishFrame({
      bytes: jpeg,
      widthIn: 8,
      heightIn: 10,
      apiKey: 'test-key-not-real',
      fetchImpl: async (url) => {
        urls.push(String(url));
        if (urls.length === 1) return new Response('missing', { status: 404 });
        return Response.json(pngPayload(false));
      },
    });
    expect(result.status).toBe(200);
    expect(urls).toHaveLength(2);
    expect(urls[1]).toContain(FRAME_MODELS[1]);
  });

  it('stops after eight calls in a minute', async () => {
    clearFinishLimit();
    let called = 0;
    const fetchImpl: typeof fetch = async () => {
      called += 1;
      return Response.json(pngPayload(true));
    };
    for (let index = 0; index < 8; index += 1) {
      const result = await handleFinishFrame({
        bytes: jpeg,
        widthIn: 8,
        heightIn: 10,
        apiKey: 'test-key-not-real',
        fetchImpl,
        now: 1_000,
      });
      expect(result.status).toBe(200);
    }
    const limited = await handleFinishFrame({
      bytes: jpeg,
      widthIn: 8,
      heightIn: 10,
      apiKey: 'test-key-not-real',
      fetchImpl,
      now: 1_000,
    });
    expect(limited).toEqual({ status: 429, error: 'limited' });
    expect(called).toBe(8);
  });

  it('rejects a sample that is not a still image', async () => {
    clearFinishLimit();
    const result = await handleFinishFrame({
      bytes: Uint8Array.from([1, 2, 3, 4]),
      widthIn: 8,
      heightIn: 10,
      apiKey: 'test-key-not-real',
      fetchImpl: async () => Response.json({}),
    });
    expect(result).toEqual({ status: 400, error: 'rejected' });
  });
});
