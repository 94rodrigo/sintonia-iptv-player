import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { requestLuna, subscribeLuna } from './luna';

class FakeBridge {
  static last: FakeBridge;
  onservicecallback: ((reply: string) => void) | null = null;
  call = vi.fn();
  cancel = vi.fn();
  constructor() {
    FakeBridge.last = this;
  }
}

beforeEach(() => {
  window.WebOSServiceBridge = FakeBridge;
});

afterEach(() => {
  delete window.WebOSServiceBridge;
  delete window.PalmServiceBridge;
  vi.useRealTimers();
});

describe('requestLuna', () => {
  it('sends the parameters, resolves with the first reply and ends the call', async () => {
    const reply = requestLuna('luna://service/method', { key: 1 });
    const bridge = FakeBridge.last;
    expect(bridge.call).toHaveBeenCalledWith('luna://service/method', '{"key":1}');
    bridge.onservicecallback?.('{"returnValue":true,"value":2}');
    await expect(reply).resolves.toEqual({ returnValue: true, value: 2 });
    expect(bridge.cancel).toHaveBeenCalledOnce();
  });

  it.each([
    ['{"returnValue":false,"errorText":"denied"}', 'denied'],
    ['{"returnValue":false}', 'unknown'],
    ['not json', 'invalid-reply'],
    ['null', 'invalid-reply'],
  ])('rejects on %s', async (raw, message) => {
    const reply = requestLuna('luna://service/method');
    FakeBridge.last.onservicecallback?.(raw);
    await expect(reply).rejects.toThrow(message);
  });

  it('gives up after the time limit', async () => {
    vi.useFakeTimers();
    const reply = requestLuna('luna://service/method', {}, 500);
    const check = expect(reply).rejects.toThrow('timeout');
    await vi.advanceTimersByTimeAsync(500);
    await check;
    expect(FakeBridge.last.cancel).toHaveBeenCalledOnce();
  });

  it('fails at once outside the TV', async () => {
    delete window.WebOSServiceBridge;
    await expect(requestLuna('luna://service/method')).rejects.toThrow('not-webos');
  });
});

describe('subscribeLuna', () => {
  it('passes on every reply until cancelled, also with the older bridge', () => {
    delete window.WebOSServiceBridge;
    window.PalmServiceBridge = FakeBridge;
    const onReply = vi.fn();
    const cancel = subscribeLuna('luna://service/method', { subscribe: true }, onReply);
    const bridge = FakeBridge.last;
    bridge.onservicecallback?.('{"n":1}');
    bridge.onservicecallback?.('{"n":2}');
    cancel();
    bridge.onservicecallback?.('{"n":3}');
    expect(onReply.mock.calls).toEqual([[{ n: 1 }], [{ n: 2 }]]);
    expect(bridge.cancel).toHaveBeenCalledOnce();
  });
});
