import { requireIdentity } from '../../../cursor/identity';
import { finishRequestGate, finishSite, handleFinishFrame } from '../../../src/frameModel';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_BODY = 6 * 1024 * 1024;

export async function POST(request: Request): Promise<Response> {
  const taskHeader = request.headers.get('x-frame-desk');
  if (finishRequestGate(taskHeader) !== 'ok') {
    return Response.json({ error: 'rejected' }, { status: 400 });
  }
  if (finishSite(request.headers.get('sec-fetch-site'), request.headers.get('origin')) !== 'ok') {
    return Response.json({ error: 'rejected' }, { status: 400 });
  }
  const viewer = await requireIdentity(request);
  if (viewer instanceof Response) return viewer;
  const declared = Number(request.headers.get('content-length') ?? '0');
  if (Number.isFinite(declared) && declared > MAX_BODY) {
    return Response.json({ error: 'rejected' }, { status: 413 });
  }
  const bytes = await readLimited(request, MAX_BODY);
  if (!bytes) return Response.json({ error: 'rejected' }, { status: 413 });

  const result = await handleFinishFrame({
    bytes,
    widthIn: Number(request.headers.get('x-opening-width')),
    heightIn: Number(request.headers.get('x-opening-height')),
    apiKey: process.env.GEMINI_API_KEY,
    task: taskHeader === 'erase' ? 'erase' : 'finish',
  });
  if (result.status !== 200) {
    return Response.json({ error: result.error }, { status: result.status });
  }
  return new Response(new Uint8Array(result.bytes).buffer, {
    status: 200,
    headers: {
      'content-type': result.mime,
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    },
  });
}

async function readLimited(request: Request, max: number): Promise<Uint8Array | null> {
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}
