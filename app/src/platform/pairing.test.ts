import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { pairingWith, type PairingEvent } from './pairing';

const SERVICE = 'com.sintonia.test.service';
const LIST = {
  type: 'm3u',
  name: 'Lista',
  address: 'https://tv.example.com/a.m3u',
  username: '',
  password: '',
  output: 'hls',
  guide: '',
  userAgent: '',
};

class Bridge {
  static all: Bridge[] = [];
  onservicecallback: ((reply: string) => void) | null = null;
  cancel = vi.fn();
  call = vi.fn();
  constructor() {
    Bridge.all.push(this);
  }
  reply(body: unknown) {
    this.onservicecallback?.(JSON.stringify(body));
  }
}

let events: PairingEvent[];
beforeEach(() => {
  vi.useFakeTimers();
  Bridge.all = [];
  events = [];
  window.WebOSServiceBridge = Bridge;
});
afterEach(() => {
  delete window.WebOSServiceBridge;
  vi.useRealTimers();
});

const open = () => {
  const pairing = pairingWith(SERVICE)({ language: 'pt-BR', onlyFile: true }, (event) =>
    events.push(event),
  );
  return { pairing, bridge: Bridge.all[0] as Bridge };
};

it('opens the page in the language of the app and passes on what happens', () => {
  const { bridge } = open();
  expect(bridge.call).toHaveBeenCalledWith(
    `luna://${SERVICE}/pairing`,
    JSON.stringify({ subscribe: true, language: 'pt-BR', onlyFile: true }),
  );
  const replies = [
    { type: 'pin', pin: '123456' },
    { type: 'ready', port: 8765, addresses: ['192.168.0.2'] },
    { type: 'paired' },
    { type: 'received', list: LIST },
  ];
  // What this version does not know is left aside.
  [{ type: 'visit' }, { type: 'received', list: { type: 'x' } }, { type: 'pin' }].forEach((body) =>
    bridge.reply({ returnValue: true, ...body }),
  );
  replies.forEach((body) => bridge.reply({ returnValue: true, ...body }));
  expect(events).toEqual(replies);
  // It stays open for as long as the user takes.
  vi.advanceTimersByTime(60_000);
  expect(events).toHaveLength(4);
});

it('takes the answers of the user to the service', async () => {
  const { pairing } = open();
  const accepted = pairing.accept();
  const call = Bridge.all[1] as Bridge;
  expect(call.call).toHaveBeenCalledWith(`luna://${SERVICE}/answer`, '{"action":"accept"}');
  call.reply({ returnValue: true, address: 'http://127.0.0.1:1/x' });
  expect(await accepted).toBe('http://127.0.0.1:1/x');
  const without = pairing.accept();
  (Bridge.all[2] as Bridge).reply({ returnValue: true, address: null });
  expect(await without).toBeNull();
  pairing.reject();
  pairing.renew();
  expect(Bridge.all.slice(3).map(({ call: { mock } }) => mock.calls[0]?.[1] as string)).toEqual([
    '{"action":"reject"}',
    '{"action":"renew"}',
  ]);
  (Bridge.all[3] as Bridge).reply({ returnValue: false });
  await vi.advanceTimersByTimeAsync(20_000);
});

it('ends once, whatever the reason', () => {
  const { bridge, pairing } = open();
  bridge.reply({ returnValue: true, type: 'closed', reason: 'attempts' });
  bridge.reply({ returnValue: true, type: 'pin', pin: '123456' });
  pairing.close();
  vi.advanceTimersByTime(60_000);
  expect(events).toEqual([{ type: 'closed', reason: 'attempts' }]);
  expect(bridge.cancel).toHaveBeenCalledOnce();
});

it('says that the service did not answer, or refused', () => {
  open();
  vi.advanceTimersByTime(15_000);
  expect(events).toEqual([{ type: 'closed', reason: 'failed' }]);
  events = [];
  open();
  (Bridge.all[1] as Bridge).reply({ returnValue: false, errorText: 'denied' });
  expect(events).toEqual([{ type: 'closed', reason: 'failed' }]);
});

it('fails at once outside the TV', () => {
  delete window.WebOSServiceBridge;
  pairingWith(SERVICE)({ language: 'en', onlyFile: false }, (event) => events.push(event));
  expect(events).toEqual([{ type: 'closed', reason: 'failed' }]);
});

it('closes in silence when the screen goes away', () => {
  const { bridge, pairing } = open();
  pairing.close();
  vi.advanceTimersByTime(60_000);
  expect(events).toEqual([]);
  expect(bridge.cancel).toHaveBeenCalledOnce();
});
