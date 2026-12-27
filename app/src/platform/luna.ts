interface ServiceBridge {
  onservicecallback: ((reply: string) => void) | null;
  call(uri: string, parameters: string): void;
  cancel(): void;
}

declare global {
  interface Window {
    WebOSServiceBridge?: new () => ServiceBridge;
    /** Older name, still present on 5.0. */
    PalmServiceBridge?: new () => ServiceBridge;
  }
}

export type LunaReply = { returnValue?: boolean; errorText?: string } & Record<string, unknown>;

export class LunaError extends Error {
  override name = 'LunaError';
}

const TIMEOUT_MS = 10_000;

function parse(reply: string): LunaReply {
  try {
    const value: unknown = JSON.parse(reply);
    if (typeof value === 'object' && value !== null) return value as LunaReply;
  } catch {
    // Falls through to the failure below.
  }
  return { returnValue: false, errorText: 'invalid-reply' };
}

/**
 * Calls a webOS service and passes on every reply until the returned function
 * is called. Outside the TV, replies once with a failure.
 */
export function subscribeLuna(
  uri: string,
  parameters: Record<string, unknown>,
  onReply: (reply: LunaReply) => void,
): () => void {
  const Bridge = window.WebOSServiceBridge ?? window.PalmServiceBridge;
  if (!Bridge) {
    onReply({ returnValue: false, errorText: 'not-webos' });
    return () => undefined;
  }
  const bridge = new Bridge();
  bridge.onservicecallback = (reply) => onReply(parse(reply));
  bridge.call(uri, JSON.stringify(parameters));
  return () => {
    bridge.onservicecallback = null;
    bridge.cancel();
  };
}

/** Calls a webOS service and resolves with its first reply. */
export function requestLuna(
  uri: string,
  parameters: Record<string, unknown> = {},
  timeout = TIMEOUT_MS,
): Promise<LunaReply> {
  return new Promise((resolve, reject) => {
    // Outside the TV the reply arrives before subscribeLuna returns.
    let cancel: () => void = () => undefined;
    const timer = setTimeout(() => {
      cancel();
      reject(new LunaError('timeout'));
    }, timeout);
    cancel = subscribeLuna(uri, parameters, (reply) => {
      clearTimeout(timer);
      cancel();
      if (reply.returnValue === false) reject(new LunaError(reply.errorText ?? 'unknown'));
      else resolve(reply);
    });
  });
}
