import { afterEach, beforeEach, expect, it } from 'vitest';
import { KEY } from '../../platform/keys';
import { keepFocus } from './keepFocus';

let stop: () => void;

const byId = (id: string) => document.getElementById(id) as HTMLElement;
const send = (target: Element, event: Event) => {
  target.dispatchEvent(event);
  return event.defaultPrevented;
};
const mouseDown = () => new MouseEvent('mousedown', { bubbles: true, cancelable: true });
const keyDown = (keyCode: number) =>
  new KeyboardEvent('keydown', { keyCode, bubbles: true, cancelable: true });

beforeEach(() => {
  document.body.innerHTML =
    '<p id="text">x</p><button id="first"></button><button id="second"><b id="label">y</b></button>';
  stop = keepFocus();
});

afterEach(() => stop());

it('blocks a click on empty space, which would clear the focus', () => {
  expect(send(byId('text'), mouseDown())).toBe(true);
});

it('allows a click on a control and on its content', () => {
  expect(send(byId('first'), mouseDown())).toBe(false);
  expect(send(byId('label'), mouseDown())).toBe(false);
});

it.each([KEY.left, KEY.up, KEY.right, KEY.down, KEY.ok])(
  'returns to the last control on key %i',
  (key) => {
    byId('second').focus();
    byId('second').blur();
    expect(send(document.body, keyDown(key))).toBe(true);
    expect(document.activeElement).toBe(byId('second'));
  },
);

it('goes to the first control when the last one is gone', () => {
  byId('second').focus();
  byId('second').remove();
  send(document.body, keyDown(KEY.down));
  expect(document.activeElement).toBe(byId('first'));
});

it('leaves keys alone when the focus is in place or there is nothing to focus', () => {
  byId('first').focus();
  expect(send(byId('first'), keyDown(KEY.ok))).toBe(false);
  document.body.innerHTML = '';
  expect(send(document.body, keyDown(KEY.ok))).toBe(false);
  expect(send(document.body, keyDown(KEY.back))).toBe(false);
});

it('goes to another control when the last one is disabled', () => {
  const second = byId('second') as HTMLButtonElement;
  second.focus();
  second.blur();
  second.disabled = true;
  send(document.body, keyDown(KEY.down));
  expect(document.activeElement).toBe(byId('first'));
});

it.each(['<textarea>', '<select>', '<label>', '<div tabindex="-1">'])(
  'allows a click on %s',
  (tag) => {
    document.body.innerHTML = tag;
    expect(send(document.body.firstElementChild as Element, mouseDown())).toBe(false);
  },
);
