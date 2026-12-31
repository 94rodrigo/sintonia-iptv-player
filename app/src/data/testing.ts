import 'fake-indexeddb/auto';
import type { Server } from 'node:http';
import { createServer, type RequestListener } from 'node:http';
import type { AddressInfo } from 'node:net';
import { emptyProfile, type Profile } from '../domain/profile';
import { createReceiver } from '../workers/receive';
import type {
  ImportReply,
  ImportRequest,
  RestRequest,
  SearchReply,
  SearchRequest,
} from './protocol';

/** Starts a server on a free port and gives its address. */
export async function listen(server: Server | RequestListener): Promise<{
  base: string;
  close: () => void;
}> {
  const running = typeof server === 'function' ? createServer(server) : server;
  await new Promise<void>((resolve) => running.listen(0, '127.0.0.1', resolve));
  const { port } = running.address() as AddressInfo;
  return {
    base: `http://127.0.0.1:${port}`,
    close: () => {
      running.closeAllConnections();
      running.close();
    },
  };
}

/** Does the work of the real worker, in the same thread. */
export function localWorker(): Worker {
  let stopped = false;
  const receive = createReceiver((data) => {
    if (!stopped) worker.onmessage?.({ data: structuredClone(data) });
  });
  const worker = {
    onmessage: null as ((event: { data: ImportReply | SearchReply }) => void) | null,
    onerror: null,
    terminate: () => {
      stopped = true;
    },
    postMessage: (request: ImportRequest | SearchRequest | RestRequest) =>
      receive(structuredClone(request)),
  };
  return worker as unknown as Worker;
}

export const m3uProfile = (address: string, part: Partial<Profile> = {}): Profile => ({
  ...emptyProfile,
  id: 'list-1',
  name: 'Lista',
  type: 'm3u',
  address,
  ...part,
});

export const xtreamProfile = (address: string, part: Partial<Profile> = {}): Profile => ({
  ...emptyProfile,
  id: 'list-2',
  name: 'Painel',
  address,
  username: 'demo',
  password: 'demo',
  ...part,
});
