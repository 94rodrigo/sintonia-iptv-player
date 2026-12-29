import { afterEach, describe, expect, it, vi } from 'vitest';
import { openProxy } from './proxy';

const SERVICE = 'com.sintonia.test.service';

class Bridge {
  static last: Bridge | null = null;
  onservicecallback: ((reply: string) => void) | null = null;
  cancel = vi.fn();
  call = vi.fn();
  constructor() {
    Bridge.last = this;
  }
  reply(body: unknown) {
    this.onservicecallback?.(JSON.stringify(body));
  }
}

afterEach(() => {
  delete window.WebOSServiceBridge;
  vi.useRealTimers();
});

describe('openProxy', () => {
  it('gives the address of the proxy and closes it', async () => {
    window.WebOSServiceBridge = Bridge;
    const opening = openProxy(SERVICE, 'Test/1');
    const bridge = Bridge.last;
    expect(bridge?.call).toHaveBeenCalledWith(
      `luna://${SERVICE}/proxy`,
      JSON.stringify({ subscribe: true, userAgent: 'Test/1' }),
    );
    bridge?.reply({ returnValue: true, type: 'ready', prefix: 'http://127.0.0.1:1/t/' });
    const proxy = await opening;
    expect(proxy.prefix).toBe('http://127.0.0.1:1/t/');
    expect(bridge?.cancel).not.toHaveBeenCalled();
    proxy.close();
    expect(bridge?.cancel).toHaveBeenCalledOnce();
  });

  it('tells when the service closes it', async () => {
    window.WebOSServiceBridge = Bridge;
    const onClosed = vi.fn();
    const opening = openProxy(SERVICE, 'x', onClosed);
    Bridge.last?.reply({ returnValue: true, type: 'ready', prefix: 'p/' });
    await opening;
    expect(onClosed).not.toHaveBeenCalled();
    Bridge.last?.reply({ returnValue: true, type: 'closed' });
    expect(onClosed).toHaveBeenCalledOnce();
    expect(Bridge.last?.cancel).toHaveBeenCalled();
  });

  it('fails when the service refuses, does not answer or does not exist', async () => {
    await expect(openProxy(SERVICE, 'x')).rejects.toMatchObject({ code: 'service' });
    window.WebOSServiceBridge = Bridge;
    const refused = openProxy(SERVICE, 'x');
    Bridge.last?.reply({ returnValue: false, errorText: 'x' });
    await expect(refused).rejects.toMatchObject({ code: 'service' });
    vi.useFakeTimers();
    const silent = openProxy(SERVICE, 'x').catch((error: unknown) => error);
    vi.advanceTimersByTime(15_000);
    expect(await silent).toMatchObject({ code: 'service' });
    expect(Bridge.last?.cancel).toHaveBeenCalled();
  });
});
