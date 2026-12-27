import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { installPointer } from './pointer';

let stop: () => void;
let under: Element | null;

const byId = (id: string) => document.getElementById(id) as HTMLElement;
const focused = () => document.activeElement?.id;
const move = (id: string) => byId(id).dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
const wheel = (id: string) =>
  byId(id).dispatchEvent(new WheelEvent('wheel', { deltaY: 120, bubbles: true }));
const place = (id: string, top: number) => {
  byId(id).getBoundingClientRect = () => new DOMRect(0, top - byId('area').scrollTop, 100, 50);
};

beforeEach(() => {
  vi.spyOn(Element.prototype, 'getClientRects').mockReturnValue([
    new DOMRect(),
  ] as unknown as DOMRectList);
  document.body.innerHTML =
    '<div id="area" data-scroll="y"><button id="first"><b id="label"></b></button><button id="second"></button></div><p id="text"></p><button id="out"></button><input id="input" />';
  byId('area').getBoundingClientRect = () => new DOMRect(0, 0, 100, 200);
  place('first', 0);
  place('second', 150);
  under = null;
  document.elementFromPoint = () => under;
  stop = installPointer();
});

afterEach(() => {
  stop();
  vi.restoreAllMocks();
});

it('focuses the item under the pointer, but not empty space', () => {
  move('label');
  expect(focused()).toBe('first');
  move('text');
  expect(focused()).toBe('first');
});

it('leaves the field alone while the user types', () => {
  byId('input').focus();
  move('first');
  expect(focused()).toBe('input');
  under = byId('second');
  wheel('first');
  expect(focused()).toBe('input');
  expect(byId('area').scrollTop).toBe(120);
});

it('scrolls with the wheel and focuses what comes under the pointer', () => {
  under = byId('second');
  wheel('first');
  expect(byId('area').scrollTop).toBe(120);
  expect(focused()).toBe('second');
});

it('does not leave the focus on an item that scrolled out of sight', () => {
  byId('first').focus();
  wheel('area');
  expect(focused()).toBe('second');
  wheel('out');
  expect(byId('area').scrollTop).toBe(120);
});

it('does not scroll what is behind a dialog', () => {
  document.body.insertAdjacentHTML('beforeend', '<div data-focus-scope=""></div>');
  wheel('area');
  expect(byId('area').scrollTop).toBe(0);
});
