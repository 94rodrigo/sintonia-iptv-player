import { Failure } from '../domain/failure';
import { subscribeLuna } from './luna';

/** The service takes about 4 s to start when it was stopped. */
const START_MS = 15_000;

export interface Proxy {
  /** Goes before an encoded address. */
  prefix: string;
  close: () => void;
}

/**
 * Asks the service of the app for a local proxy that sends another
 * User-Agent, which web pages cannot do. It works until it is closed, here or
 * by the service, which does not keep one that nobody uses.
 */
export function openProxy(
  service: string,
  userAgent: string,
  onClosed: () => void = () => undefined,
): Promise<Proxy> {
  return new Promise((resolve, reject) => {
    let close: () => void = () => undefined;
    const fail = () => {
      clearTimeout(timer);
      close();
      reject(new Failure('service'));
    };
    const timer = setTimeout(fail, START_MS);
    close = subscribeLuna(`luna://${service}/proxy`, { subscribe: true, userAgent }, (reply) => {
      const { prefix } = reply;
      if (reply.returnValue === false || typeof prefix !== 'string') {
        fail();
        onClosed();
        return;
      }
      clearTimeout(timer);
      resolve({ prefix, close });
    });
  });
}
