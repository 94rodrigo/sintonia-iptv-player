import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { normalizeInput } from './input';
import { KEY } from './keys';

let stop: () => void;
const repeats: boolean[] = [];
const onKey = (event: KeyboardEvent) => repeats.push(event.repeat);
const onMove = vi.fn();

const key = (type: 'keydown' | 'keyup', time: number, repeat = false) => {
  const event = new KeyboardEvent(type, { keyCode: KEY.ok, repeat, bubbles: true });
  Object.defineProperty(event, 'timeStamp', { value: time });
  document.body.dispatchEvent(event);
};
const move = (clientX: number, clientY: number) =>
  document.body.dispatchEvent(new MouseEvent('mousemove', { clientX, clientY, bubbles: true }));

beforeEach(() => {
  stop = normalizeInput();
  repeats.length = 0;
  onMove.mockClear();
  document.addEventListener('keydown', onKey);
  document.addEventListener('mousemove', onMove);
});

afterEach(() => {
  stop();
  document.removeEventListener('keydown', onKey);
  document.removeEventListener('mousemove', onMove);
});

it('marks a key held down, even when the TV does not', () => {
  key('keydown', 0);
  key('keydown', 500);
  key('keydown', 550);
  key('keyup', 600);
  key('keydown', 700);
  expect(repeats).toEqual([false, true, true, false]);
});

it('takes a key for new when its release got lost', () => {
  key('keydown', 0);
  key('keydown', 5000);
  key('keydown', 5100);
  window.dispatchEvent(new Event('blur'));
  key('keydown', 5200);
  expect(repeats).toEqual([false, false, true, false]);
});

it('drops moves of a pointer that stands still', () => {
  move(10, 10);
  move(10, 10);
  move(10, 11);
  expect(onMove).toHaveBeenCalledTimes(2);
});
