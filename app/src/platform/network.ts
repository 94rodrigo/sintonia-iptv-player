import { requestLuna, subscribeLuna, type LunaReply } from './luna';

/** LG documents the first one, and the other for some versions. */
const SERVICES = ['com.palm.connectionmanager', 'com.webos.service.connectionmanager'];
const TIMEOUT_MS = 3000;

const isConnected = (value: unknown): boolean =>
  typeof value === 'object' && value !== null && (value as LunaReply)['state'] === 'connected';

export interface Network {
  /** Wi-Fi or cable, even if it only reaches the home. */
  connected: boolean;
  internet: boolean;
}

/** Null when the answer says nothing about the network. */
function read(reply: LunaReply): Network | null {
  const internet = reply['isInternetConnectionAvailable'];
  if (typeof internet !== 'boolean') return null;
  const connected = internet || isConnected(reply['wifi']) || isConnected(reply['wired']);
  return { connected, internet };
}

/** The network as the TV sees it. Outside of it, as the browser does. */
export async function readNetwork(): Promise<Network> {
  for (const service of SERVICES) {
    try {
      const network = read(await requestLuna(`luna://${service}/getStatus`, {}, TIMEOUT_MS));
      if (network) return network;
    } catch {
      // The next one may answer.
    }
  }
  const online = navigator.onLine !== false;
  return { connected: online, internet: online };
}

/** Tells when the network comes back. It may tell more than once. */
export function onNetworkBack(handler: () => void): () => void {
  let last: Network = { connected: true, internet: true };
  let cancel: () => void = () => undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  const listen = (index: number) => {
    const service = SERVICES[index];
    if (stopped || service === undefined) return;
    const giveUp = () => {
      cancel();
      listen(index + 1);
    };
    // Some versions have the service and never answer.
    timer = setTimeout(giveUp, TIMEOUT_MS);
    cancel = subscribeLuna(`luna://${service}/getStatus`, { subscribe: true }, (reply) => {
      const network = read(reply);
      if (network) {
        clearTimeout(timer);
        const isBack =
          (network.internet && !last.internet) || (network.connected && !last.connected);
        last = network;
        if (isBack) handler();
      } else if (reply.returnValue === false) {
        clearTimeout(timer);
        // Outside the TV this comes before subscribeLuna returns.
        timer = setTimeout(giveUp, 0);
      }
    });
  };
  listen(0);
  window.addEventListener('online', handler);
  return () => {
    stopped = true;
    clearTimeout(timer);
    cancel();
    window.removeEventListener('online', handler);
  };
}
