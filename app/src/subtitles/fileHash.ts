const PART = 64 * 1024;
const WORD = 0x1_0000_0000;

/** A 64-bit number in two halves, since Chromium 68 mixes no other kind well. */
interface Sum {
  low: number;
  high: number;
}

function add(sum: Sum, low: number, high: number): void {
  const total = sum.low + low;
  sum.low = total % WORD;
  sum.high = (sum.high + high + Math.floor(total / WORD)) % WORD;
}

function addPart(sum: Sum, bytes: Uint8Array): void {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let at = 0; at + 8 <= bytes.length; at += 8) {
    add(sum, view.getUint32(at, true), view.getUint32(at + 4, true));
  }
}

const hex = (value: number): string => value.toString(16).padStart(8, '0');

/** The size of the file plus its first and last 64 KB, as OpenSubtitles defines it. */
export function hashOf(size: number, first: Uint8Array, last: Uint8Array): string {
  const sum: Sum = { low: 0, high: 0 };
  add(sum, size % WORD, Math.floor(size / WORD));
  addPart(sum, first);
  addPart(sum, last);
  return hex(sum.high) + hex(sum.low);
}

/** Null when the answer is not the piece that was asked for: it could be the whole film. */
async function readPart(address: string, from: number, signal: AbortSignal) {
  const to = from + PART - 1;
  const response = await fetch(address, {
    headers: { Range: `bytes=${from}-${to}` },
    signal,
    cache: 'no-store',
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
  });
  const range = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(response.headers.get('content-range') ?? '');
  const reader = response.body?.getReader();
  if (response.status !== 206 || !range || !reader) return null;
  if (Number(range[1]) !== from || Number(range[2]) !== to) return null;
  const bytes = new Uint8Array(PART);
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (length + value.length > PART) return null;
    bytes.set(value, length);
    length += value.length;
  }
  return length === PART ? { bytes, size: Number(range[3]) } : null;
}

/** Null when the server does not send pieces, or the time is over. It never fails. */
export async function hashFile(address: string, signal: AbortSignal): Promise<string | null> {
  if (signal.aborted) return null;
  const controller = new AbortController();
  const stop = () => controller.abort();
  signal.addEventListener('abort', stop);
  try {
    const first = await readPart(address, 0, controller.signal);
    if (!first || first.size < 2 * PART) return null;
    const { size } = first;
    const last = await readPart(address, size - PART, controller.signal);
    return last && hashOf(size, first.bytes, last.bytes);
  } catch {
    return null;
  } finally {
    signal.removeEventListener('abort', stop);
    // Closes the connection when the answer was the whole film.
    controller.abort();
  }
}
