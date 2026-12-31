import { readReceived, type ReceivedList } from '../domain/received';
import { requestLuna, subscribeLuna } from './luna';

/** The service takes about 4 s to start when it was stopped. */
const START_MS = 15_000;

export interface PairingOptions {
  /** Of the page that the computer opens. */
  language: string;
  /** A new list, the file of one that is already here, or the key of a provider of subtitles. */
  asks: 'list' | 'file' | 'key';
}

export type PairingEvent =
  | { type: 'ready'; port: number; addresses: string[] }
  | { type: 'pin'; pin: string }
  | { type: 'paired' }
  | { type: 'received'; list: ReceivedList }
  | { type: 'key'; key: string }
  /** `failed`: the service did not answer, or could not open the page. */
  | { type: 'closed'; reason: 'time' | 'attempts' | 'failed' };

export interface Pairing {
  /** Keeps what was received. Resolves with the address of the file, if it is one. */
  accept: () => Promise<string | null>;
  /** Lets the computer change what it sent. */
  reject: () => void;
  /** Another PIN, for another device. */
  renew: () => void;
  close: () => void;
}

export type OpenPairing = (
  options: PairingOptions,
  onEvent: (event: PairingEvent) => void,
) => Pairing;

function readEvent(reply: Record<string, unknown>): PairingEvent | null {
  const { type, port, addresses, pin, reason } = reply;
  if (type === 'ready' && typeof port === 'number' && Array.isArray(addresses)) {
    return { type, port, addresses: addresses.filter((ip) => typeof ip === 'string') };
  }
  if (type === 'pin' && typeof pin === 'string') return { type, pin };
  if (type === 'paired') return { type };
  if (type === 'received') {
    const list = readReceived(reply['list']);
    return list && { type, list };
  }
  if (type === 'key' && typeof reply['key'] === 'string') return { type, key: reply['key'] };
  if (type === 'closed') {
    return { type, reason: reason === 'time' || reason === 'attempts' ? reason : 'failed' };
  }
  return null;
}

/**
 * Asks the service of the app to open the page of the setup in the network of
 * the home. It stays there until it is closed, or until it ends by itself.
 */
export const pairingWith =
  (service: string): OpenPairing =>
  (options, onEvent) => {
    let isOpen = true;
    let unsubscribe: () => void = () => undefined;
    const close = () => {
      if (!isOpen) return;
      isOpen = false;
      clearTimeout(timer);
      unsubscribe();
    };
    const end = (event: PairingEvent) => {
      if (!isOpen) return;
      close();
      onEvent(event);
    };
    const timer = setTimeout(() => end({ type: 'closed', reason: 'failed' }), START_MS);
    const answer = (action: string) => requestLuna(`luna://${service}/answer`, { action });
    // What is not answered is noticed by the session itself, when it ends.
    const tell = (action: string) => void answer(action).catch(() => undefined);
    const stop = subscribeLuna(
      `luna://${service}/pairing`,
      { subscribe: true, ...options },
      (reply) => {
        if (reply.returnValue === false) {
          end({ type: 'closed', reason: 'failed' });
          return;
        }
        const event = readEvent(reply);
        if (!event || !isOpen) return;
        if (event.type === 'ready') clearTimeout(timer);
        if (event.type === 'closed') end(event);
        else onEvent(event);
      },
    );
    unsubscribe = stop;
    // Outside the TV it ends before there is something to cancel.
    if (!isOpen) stop();
    return {
      accept: async () => {
        const { address } = await answer('accept');
        return typeof address === 'string' ? address : null;
      },
      reject: () => tell('reject'),
      renew: () => tell('renew'),
      close,
    };
  };
