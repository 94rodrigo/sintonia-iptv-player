import { afterEach, describe, expect, it, vi } from 'vitest';
import { leaveApp, onBack } from './back';
import { KEY } from './keys';

const press = (keyCode: number) => {
  const event = new KeyboardEvent('keydown', { keyCode, cancelable: true });
  window.dispatchEvent(event);
  return event;
};

afterEach(() => {
  delete window.webOSSystem;
  delete window.PalmSystem;
});

describe('onBack', () => {
  it.each([KEY.back, KEY.escape])('handles key %i and blocks its default action', (key) => {
    const handler = vi.fn();
    const stop = onBack(handler);
    expect(press(key).defaultPrevented).toBe(true);
    expect(handler).toHaveBeenCalledOnce();
    stop();
  });

  it('ignores other keys', () => {
    const handler = vi.fn();
    const stop = onBack(handler);
    expect(press(KEY.ok).defaultPrevented).toBe(false);
    expect(handler).not.toHaveBeenCalled();
    stop();
  });

  it('stops listening after cleanup', () => {
    const handler = vi.fn();
    onBack(handler)();
    press(KEY.back);
    expect(handler).not.toHaveBeenCalled();
  });

  it('removes only its own listener', () => {
    const first = vi.fn();
    const second = vi.fn();
    const stopFirst = onBack(first);
    const stopSecond = onBack(second);
    stopFirst();
    press(KEY.back);
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledOnce();
    stopSecond();
  });

  it('acts once per press, not again on release', () => {
    const handler = vi.fn();
    const stop = onBack(handler);
    press(KEY.back);
    window.dispatchEvent(new KeyboardEvent('keyup', { keyCode: KEY.back }));
    expect(handler).toHaveBeenCalledOnce();
    stop();
  });
});

describe('leaveApp', () => {
  it('prefers webOSSystem', () => {
    const current = vi.fn();
    const legacy = vi.fn();
    window.webOSSystem = { platformBack: current };
    window.PalmSystem = { platformBack: legacy };
    expect(leaveApp()).toBe(true);
    expect(current).toHaveBeenCalledOnce();
    expect(legacy).not.toHaveBeenCalled();
  });

  it('uses PalmSystem when webOSSystem is missing', () => {
    const legacy = vi.fn();
    window.PalmSystem = { platformBack: legacy };
    expect(leaveApp()).toBe(true);
    expect(legacy).toHaveBeenCalledOnce();
  });

  it('calls platformBack as a method of the system object', () => {
    // Native host functions throw "Illegal invocation" when detached.
    const platformBack = vi.fn(function (this: unknown) {
      return this;
    });
    window.webOSSystem = { platformBack };
    leaveApp();
    expect(platformBack).toHaveReturnedWith(window.webOSSystem);
  });

  it('reports failure when the system has no platformBack', () => {
    window.webOSSystem = {};
    expect(leaveApp()).toBe(false);
  });

  it('does nothing outside the TV', () => {
    expect(leaveApp()).toBe(false);
  });
});

it('ignores the repeats of a held key but still blocks its default action', () => {
  const handler = vi.fn();
  const stop = onBack(handler);
  press(KEY.back);
  const repeated = new KeyboardEvent('keydown', {
    keyCode: KEY.back,
    repeat: true,
    cancelable: true,
  });
  window.dispatchEvent(repeated);
  expect(repeated.defaultPrevented).toBe(true);
  expect(handler).toHaveBeenCalledOnce();
  stop();
});

it('uses PalmSystem when webOSSystem has no platformBack', () => {
  const legacy = vi.fn();
  window.webOSSystem = {};
  window.PalmSystem = { platformBack: legacy };
  expect(leaveApp()).toBe(true);
  expect(legacy).toHaveBeenCalledOnce();
});
