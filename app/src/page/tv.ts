import nacl from 'tweetnacl';
import type { ReceivedList } from '../domain/received';

/** `code`: nobody is connected. The others are of the device that is. */
export type TvState = 'code' | 'filling' | 'waiting' | 'sending' | 'done';

export type TvErrorCode =
  /** The PIN is not the one on the TV. */
  | 'pin'
  /** Too many mistakes from this device. */
  | 'blocked'
  /** Another device is connected. */
  | 'taken'
  /** The TV still asks the user about what came before. */
  | 'waiting'
  /** The TV let go of this device. */
  | 'unpaired'
  /** The setup on the TV ended, or started again. */
  | 'closed'
  | 'unreachable'
  | 'unknown';

const KNOWN: readonly string[] = ['pin', 'blocked', 'taken', 'waiting', 'unpaired', 'closed'];

export class TvError extends Error {
  override name = 'TvError';
  constructor(
    readonly code: TvErrorCode,
    /** Milliseconds until the TV accepts another try. */
    readonly wait = 0,
  ) {
    super(code);
  }
}

interface Session {
  id: string;
  own: nacl.BoxKeyPair;
  publicKey: string;
  shared: Uint8Array;
  /**
   * Of the file, which the TV takes only once. Not kept with the other one:
   * a copy of this tab would encrypt another file with it.
   */
  fileKey: Uint8Array;
}

/** What the service takes at once. */
const PIECE_BYTES = 256 * 1024;
/** The TV answers a piece only when the app has read it. */
const PIECE_MS = 70_000;
const ANSWER_MS = 15_000;
/** The same piece again, when the network fails in the middle. */
const TRIES = 5;
const PAUSE_MS = 1500;
const KEPT = 'sintonia-tv';

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const encode = (bytes: Uint8Array): string => {
  let text = '';
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text);
};

const decode = (text: string): Uint8Array =>
  Uint8Array.from(atob(text), (letter) => letter.charCodeAt(0));

/** Each piece has its own number, and each file its own key. */
function pieceNonce(index: number): Uint8Array {
  const nonce = new Uint8Array(nacl.secretbox.nonceLength);
  new DataView(nonce.buffer).setUint32(nonce.length - 4, index);
  return nonce;
}

interface Options {
  fetch?: typeof fetch;
  /** Survives the browser loading the page again, which phones do a lot. */
  storage?: Pick<Storage, 'getItem' | 'setItem'>;
  pause?: number;
}

/** The TV, as the page talks to it. See `service/src/pairing.js`. */
export class Tv {
  private session: Session | null = null;
  private readonly fetch: typeof fetch;
  private readonly storage: Options['storage'];
  private readonly pause: number;

  constructor(options: Options = {}) {
    this.fetch = options.fetch ?? ((...request) => fetch(...request));
    this.storage = options.storage;
    this.pause = options.pause ?? PAUSE_MS;
  }

  private async ask(path: string, init: RequestInit = {}, limit = ANSWER_MS): Promise<unknown> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), limit);
    let status: number;
    let body: Record<string, unknown>;
    try {
      const response = await this.fetch(path, {
        ...init,
        cache: 'no-store',
        signal: controller.signal,
      });
      status = response.status;
      body = (await response.json()) as Record<string, unknown>;
    } catch {
      throw new TvError('unreachable');
    } finally {
      clearTimeout(timer);
    }
    const wait = typeof body['wait'] === 'number' ? body['wait'] : 0;
    if (status === 429) {
      await sleep(wait);
      return this.ask(path, init, limit);
    }
    if (status === 200) return body;
    const code = KNOWN.find((known) => known === body['error']) ?? 'unknown';
    throw new TvError(code as TvErrorCode, wait);
  }

  /** Finds the TV. Resolves to whether this page was already connected to it. */
  async connect(): Promise<boolean> {
    const { id, publicKey } = (await this.ask('/session')) as { id: string; publicKey: string };
    if (this.session?.id !== id) {
      const kept = this.recover(id);
      const own = kept ?? nacl.box.keyPair();
      const shared = nacl.box.before(decode(publicKey), own.secretKey);
      const fileKey = nacl.randomBytes(nacl.secretbox.keyLength);
      this.session = { id, own, shared, fileKey, publicKey: encode(own.publicKey) };
      this.keep(`${id} ${encode(own.secretKey)}`);
    }
    if ((await this.state()) === 'code') return false;
    try {
      // The TV knows this page by its key, and does not look at the PIN.
      await this.pair('');
      return true;
    } catch (error) {
      if (error instanceof TvError && error.code === 'taken') return false;
      throw error;
    }
  }

  private recover(id: string): nacl.BoxKeyPair | null {
    try {
      const [known, secret] = (this.storage?.getItem(KEPT) ?? '').split(' ');
      return known === id && secret ? nacl.box.keyPair.fromSecretKey(decode(secret)) : null;
    } catch {
      return null;
    }
  }

  private keep(text: string): void {
    try {
      this.storage?.setItem(KEPT, text);
    } catch {
      // A private window. Loading the page again asks for another PIN.
    }
  }

  /** Leaves nothing behind that could open what was sent. */
  forget(): void {
    this.session = null;
    this.keep('');
  }

  private async send(content: object): Promise<void> {
    if (!this.session) throw new TvError('closed');
    const { id, publicKey, shared } = this.session;
    const nonce = nacl.randomBytes(nacl.box.nonceLength);
    const text = new TextEncoder().encode(JSON.stringify(content));
    const box = nacl.box.after(text, nonce, shared);
    await this.ask('/messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, publicKey, nonce: encode(nonce), box: encode(box) }),
    });
  }

  pair(pin: string): Promise<void> {
    return this.send({ type: 'pair', pin });
  }

  /** Asks the user, at the TV, whether to keep the list. */
  sendList(list: ReceivedList): Promise<void> {
    const fileKey = list.type === 'file' && this.session ? this.session.fileKey : null;
    return this.send({ type: 'list', list, ...(fileKey && { key: encode(fileKey) }) });
  }

  /** The same, with the key of a provider of subtitles. */
  sendKey(value: string): Promise<void> {
    return this.send({ type: 'key', value });
  }

  async state(): Promise<TvState> {
    const { id, state } = (await this.ask('/state')) as { id: string; state: TvState };
    if (id !== this.session?.id) throw new TvError('closed');
    return state;
  }

  /** Sends the file, piece by piece, after the user accepted it. */
  async upload(file: Blob, onProgress: (sent: number) => void): Promise<void> {
    if (!this.session) throw new TvError('closed');
    const { fileKey } = this.session;
    for (let index = 0; index * PIECE_BYTES < file.size; index += 1) {
      const from = index * PIECE_BYTES;
      const piece = file.slice(from, from + PIECE_BYTES);
      // Older browsers have no `Blob.arrayBuffer`.
      const bytes = new Uint8Array(await new Response(piece).arrayBuffer());
      const box = nacl.secretbox(bytes, pieceNonce(index), fileKey);
      await this.sendPiece(index, box);
      onProgress(from + bytes.length);
    }
  }

  private async sendPiece(index: number, box: Uint8Array): Promise<void> {
    const request = {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: box as Uint8Array<ArrayBuffer>,
    };
    for (let tried = 1; ; tried += 1) {
      try {
        await this.ask(`/pieces/${index}`, request, PIECE_MS);
        return;
      } catch (error) {
        const isNetwork = error instanceof TvError && error.code === 'unreachable';
        if (!isNetwork || tried === TRIES) throw error;
        await sleep(this.pause);
      }
    }
  }
}
