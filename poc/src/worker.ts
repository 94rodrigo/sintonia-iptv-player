import { Cancelled } from './report';

export interface ImportResult {
  items: number;
  parseMs: number;
  storeMs: number;
}

export interface QuotaResult {
  megabytes: number;
  error: string | null;
}

/**
 * Runs inside a Blob worker, from its own source text. It must not use
 * anything declared outside of it.
 */
function work() {
  const DATABASE = 'poc';

  const open = () =>
    new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(DATABASE, 1);
      request.onupgradeneeded = () => request.result.createObjectStore('data');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });

  const remove = () =>
    new Promise<void>((resolve) => {
      const request = indexedDB.deleteDatabase(DATABASE);
      request.onsuccess = () => resolve();
      request.onerror = () => resolve();
      request.onblocked = () => resolve();
    });

  const put = (database: IDBDatabase, key: number, value: unknown) =>
    new Promise<void>((resolve, reject) => {
      const transaction = database.transaction('data', 'readwrite');
      transaction.objectStore('data').put(value, key);
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error);
      transaction.onerror = () => reject(transaction.error);
    });

  const importList = async (url: string) => {
    const started = performance.now();
    let storeMs = 0;
    let items = 0;
    let chunkIndex = 0;
    let chunk: string[][] = [];
    let info: string[] | null = null;
    let rest = '';
    const attribute = (line: string, name: string) => {
      const start = line.indexOf(`${name}="`);
      if (start < 0) return '';
      const from = start + name.length + 2;
      return line.slice(from, line.indexOf('"', from));
    };
    await remove();
    const database = await open();
    const store = async () => {
      const before = performance.now();
      await put(database, chunkIndex, chunk);
      storeMs += performance.now() - before;
      chunkIndex += 1;
      chunk = [];
    };
    const readLine = (line: string) => {
      if (line.startsWith('#EXTINF')) {
        info = [
          line.slice(line.lastIndexOf(',') + 1),
          attribute(line, 'tvg-id'),
          attribute(line, 'tvg-logo'),
          attribute(line, 'group-title'),
        ];
      } else if (info && line !== '' && !line.startsWith('#')) {
        chunk.push(info.concat(line));
        items += 1;
        info = null;
      }
    };
    const response = await fetch(url);
    if (!response.body) throw new Error('no stream');
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    for (;;) {
      const { done, value } = await reader.read();
      // Chromium 68 refuses decode(undefined).
      rest += value ? decoder.decode(value, { stream: true }) : decoder.decode();
      const lines = rest.split('\n');
      rest = done ? '' : (lines.pop() as string);
      lines.forEach(readLine);
      if (chunk.length >= 2000) await store();
      if (done) break;
    }
    if (chunk.length > 0) await store();
    database.close();
    const total = performance.now() - started;
    return { items, parseMs: Math.round(total - storeMs), storeMs: Math.round(storeMs) };
  };

  /** Fills the storage until it is refused, then empties it. */
  const measureQuota = async (limit: number) => {
    await remove();
    const database = await open();
    let megabytes = 0;
    let error: string | null = null;
    while (megabytes < limit) {
      const block = new Uint8Array(1024 * 1024);
      // Random data, so that compression does not hide the real size.
      for (let i = 0; i < block.length; i += 65536) {
        crypto.getRandomValues(block.subarray(i, i + 65536));
      }
      try {
        await put(database, megabytes, block);
      } catch (reason) {
        error = String((reason as Error | null)?.name ?? reason);
        break;
      }
      megabytes += 1;
    }
    database.close();
    await remove();
    return { megabytes, error };
  };

  self.onmessage = (event: MessageEvent<{ task: string; argument: string | number }>) => {
    const { task, argument } = event.data;
    const run =
      task === 'import' ? importList(argument as string) : measureQuota(argument as number);
    run.then(
      (result) => self.postMessage({ result }),
      (error: unknown) => self.postMessage({ error: String(error) }),
    );
  };
}

export function runWorker<T>(
  task: string,
  argument: string | number,
  timeout: number,
  signal: AbortSignal,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(new Blob([`(${work.toString()})()`]));
    const worker = new Worker(url);
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
      worker.terminate();
      URL.revokeObjectURL(url);
    };
    const cancel = () => {
      finish();
      reject(new Cancelled());
    };
    signal.addEventListener('abort', cancel);
    const timer = setTimeout(() => {
      finish();
      reject(new Error('timeout'));
    }, timeout);
    worker.onmessage = (event: MessageEvent<{ result?: T; error?: string }>) => {
      finish();
      if (event.data.result !== undefined) resolve(event.data.result);
      else reject(new Error(event.data.error));
    };
    worker.onerror = (event) => {
      finish();
      reject(new Error(event.message));
    };
    worker.postMessage({ task, argument });
  });
}
