import { afterEach, expect, it, vi } from 'vitest';
import { onNetworkBack, readNetwork } from './network';

type Answer = Record<string, unknown> | null;

/** A TV that answers by the name of the service. Null leaves it without an answer. */
function stubTv(answers: Record<string, Answer>) {
  const calls: { uri: string; parameters: string; reply: (answer: Answer) => void }[] = [];
  const cancelled = vi.fn();
  window.WebOSServiceBridge = class {
    onservicecallback: ((reply: string) => void) | null = null;
    call(uri: string, parameters: string) {
      const reply = (answer: Answer) => this.onservicecallback?.(JSON.stringify(answer));
      calls.push({ uri, parameters, reply });
      const answer = Object.entries(answers).find(([name]) => uri.includes(name))?.[1];
      if (answer) setTimeout(() => reply(answer), 0);
    }
    cancel() {
      cancelled();
    }
  };
  return { calls, cancelled };
}

afterEach(() => {
  delete window.WebOSServiceBridge;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const OFF = { isInternetConnectionAvailable: false, wifi: { state: 'disconnected' } };
const ON = { isInternetConnectionAvailable: true, wifi: { state: 'connected' } };

it('asks the TV, by either name of the service', async () => {
  stubTv({ palm: OFF });
  expect(await readNetwork()).toEqual({ connected: false, internet: false });
  stubTv({ palm: { returnValue: false }, 'webos.service': ON });
  expect(await readNetwork()).toEqual({ connected: true, internet: true });
  stubTv({ palm: { ...OFF, wired: { state: 'connected' } } });
  expect(await readNetwork()).toEqual({ connected: true, internet: false });
});

it('goes by the browser when the TV does not say', async () => {
  expect(await readNetwork()).toEqual({ connected: true, internet: true });
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  expect(await readNetwork()).toEqual({ connected: false, internet: false });
  vi.useFakeTimers();
  stubTv({ palm: null, 'webos.service': { other: 1 } });
  const answer = readNetwork();
  await vi.advanceTimersByTimeAsync(4000);
  expect(await answer).toEqual({ connected: false, internet: false });
});

it('tells when the network comes back, and not that it is there', () => {
  const { calls, cancelled } = stubTv({});
  const handler = vi.fn();
  const stop = onNetworkBack(handler);
  const [call] = calls;
  expect(JSON.parse(call?.parameters ?? '')).toEqual({ subscribe: true });
  call?.reply(ON);
  expect(handler).not.toHaveBeenCalled();
  call?.reply(OFF);
  call?.reply(ON);
  call?.reply(ON);
  expect(handler).toHaveBeenCalledOnce();
  stop();
  expect(cancelled).toHaveBeenCalled();
});

it('listens by the other name when the first one fails, and to the browser', () => {
  vi.useFakeTimers();
  const { calls } = stubTv({});
  const handler = vi.fn();
  const stop = onNetworkBack(handler);
  calls[0]?.reply({ returnValue: false });
  vi.advanceTimersByTime(10);
  expect(calls[1]?.uri).toContain('webos.service');
  window.dispatchEvent(new Event('online'));
  expect(handler).toHaveBeenCalledOnce();
  calls[1]?.reply({ returnValue: false });
  vi.advanceTimersByTime(10);
  expect(calls).toHaveLength(2);
  stop();
  window.dispatchEvent(new Event('online'));
  expect(handler).toHaveBeenCalledOnce();
});

it('listens by the other name when the first one says nothing', () => {
  vi.useFakeTimers();
  const { calls, cancelled } = stubTv({});
  const handler = vi.fn();
  const stop = onNetworkBack(handler);
  vi.advanceTimersByTime(3100);
  expect(cancelled).toHaveBeenCalledOnce();
  expect(calls).toHaveLength(2);
  // At home without the internet, a server of the home may answer again.
  calls[1]?.reply(OFF);
  calls[1]?.reply({ isInternetConnectionAvailable: false, wifi: { state: 'connected' } });
  expect(handler).toHaveBeenCalledOnce();
  vi.advanceTimersByTime(10_000);
  expect(calls).toHaveLength(2);
  stop();
});
