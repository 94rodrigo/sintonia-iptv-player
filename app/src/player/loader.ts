import mpegts from 'mpegts.js';

/**
 * Reads a stream for the reserve player. The loader that it comes with only
 * lets go of the connection when another piece arrives: from a stream that
 * stopped none does, and the provider goes on counting it as a screen in use.
 */
export class StreamLoader extends mpegts.BaseLoader {
  private controller: AbortController | null = null;

  constructor() {
    super('sintonia-stream');
    // The pieces are small: they are put together before they are read.
    this._needStash = true;
  }

  override destroy(): void {
    this.abort();
    super.destroy();
  }

  override abort(): void {
    this.controller?.abort();
    this.controller = null;
    this._status = mpegts.LoaderStatus.kComplete;
  }

  override open({ url }: { url: string }, { from }: { from: number }): void {
    const controller = new AbortController();
    this.controller = controller;
    this._status = mpegts.LoaderStatus.kConnecting;
    this.read(url, from, controller.signal).catch(() => {
      // What was wrong may name the address, so it stays here.
      if (!controller.signal.aborted) this.fail(mpegts.LoaderErrors.EXCEPTION, -1);
    });
  }

  private fail(type: typeof mpegts.LoaderErrors.EXCEPTION | 'HttpStatusCodeInvalid', code: number) {
    this._status = mpegts.LoaderStatus.kError;
    this.onError(type as never, { code, msg: '' });
  }

  private async read(url: string, from: number, signal: AbortSignal): Promise<void> {
    const response = await fetch(url, {
      signal,
      cache: 'no-store',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
    });
    if (signal.aborted) return;
    if (!response.ok || !response.body) {
      this.fail('HttpStatusCodeInvalid', response.status);
      return;
    }
    const reader = response.body.getReader();
    let received = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (signal.aborted) return;
      if (done) break;
      this._status = mpegts.LoaderStatus.kBuffering;
      const start = from + received;
      received += value.byteLength;
      // The player keeps the buffer, so it gets one with nothing else in it.
      const isWhole = value.byteLength === value.buffer.byteLength;
      const piece = isWhole ? value : value.slice();
      this.onDataArrival(piece.buffer, start, received);
    }
    this._status = mpegts.LoaderStatus.kComplete;
    this.onComplete(from, from + received - 1);
  }
}
