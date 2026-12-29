import { afterEach, beforeEach, expect, it, vi } from 'vitest';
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
  // jsdom has no layout: without this, every item would count as hidden.
  vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([
    new DOMRect(),
  ] as unknown as DOMRectList);
  document.body.innerHTML =
    '<p id="text">x</p><button id="first"></button><button id="second"><b id="label">y</b></button>';
  stop = keepFocus();
});

afterEach(() => {
  stop();
  vi.restoreAllMocks();
});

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

it('does not let a click give the focus to an area that is not a control', () => {
  document.body.innerHTML = '<div tabindex="-1"></div>';
  expect(send(document.body.firstElementChild as Element, mouseDown())).toBe(true);
});

it('moves to the closest item as soon as the focused one disappears', async () => {
  document.body.innerHTML +=
    '<nav data-focus-side=""><button id="menu"></button></nav><button id="far"></button>';
  const place = { menu: 0, first: 300, second: 200, far: 900 };
  for (const [id, top] of Object.entries(place)) {
    byId(id).getBoundingClientRect = () => new DOMRect(0, top, 100, 50);
  }
  byId('second').focus();
  byId('second').remove();
  await Promise.resolve();
  expect(document.activeElement).toBe(byId('first'));
});

it.each(['<textarea>', '<select>', '<label>', '<div tabindex="0">'])(
  'allows a click on %s',
  (tag) => {
    document.body.innerHTML = tag;
    expect(send(document.body.firstElementChild as Element, mouseDown())).toBe(false);
  },
);

it('goes from the main button to the main one of what came next', async () => {
  // The other one is at the same distance and comes first.
  document.body.innerHTML = '<div id="box"><button id="cancel" data-autofocus></button></div>';
  byId('cancel').focus();
  byId('box').innerHTML = '<button id="other"></button><button id="main" data-autofocus></button>';
  await Promise.resolve();
  expect(document.activeElement).toBe(byId('main'));
});
