import { afterEach, beforeEach, expect, it } from 'vitest';
import { alignTop, distance, moveFocus, reveal } from './spatial';

const box = (left: number, top: number, width = 100, height = 50) =>
  new DOMRect(left, top, width, height);

/** Items placed by hand, since jsdom has no layout. */
function place(html: string) {
  document.body.innerHTML = html;
  for (const item of document.querySelectorAll<HTMLElement>('[data-box]')) {
    const [left = 0, top = 0] = (item.dataset['box'] ?? '').split(',').map(Number);
    item.getBoundingClientRect = () => box(left, top);
    item.getClientRects = () => [box(left, top)] as unknown as DOMRectList;
  }
}
const focus = (id: string) => document.getElementById(id)?.focus();
const focused = () => document.activeElement?.id;

beforeEach(() => place(''));
afterEach(() => place(''));

it('ignores what is not in that direction', () => {
  expect(distance(box(0, 0), box(200, 0), 'right')).not.toBeNull();
  expect(distance(box(0, 0), box(200, 0), 'left')).toBeNull();
  expect(distance(box(0, 0), box(200, 0), 'down')).toBeNull();
});

it('prefers the item straight ahead to a closer one aside', () => {
  const ahead = distance(box(0, 0), box(200, 0), 'right') ?? Infinity;
  const aside = distance(box(0, 0), box(120, 100), 'right') ?? 0;
  expect(ahead).toBeLessThan(aside);
});

it('moves to the neighbour and stays at the edge', () => {
  place(
    '<button id="a" data-box="0,0"></button><button id="b" data-box="200,0"></button><button id="c" data-box="0,100"></button>',
  );
  focus('a');
  expect(moveFocus('right')).toBe(true);
  expect(focused()).toBe('b');
  expect(moveFocus('right')).toBe(false);
  expect(focused()).toBe('b');
});

it('never takes the menu for the item below', () => {
  place(
    '<nav data-focus-side=""><button id="menu" data-box="0,100"></button></nav><button id="a" data-box="50,0"></button>',
  );
  focus('a');
  expect(moveFocus('down')).toBe(false);
});

it('enters a group by its chosen item', () => {
  place(
    '<button id="a" data-box="200,0"></button><div data-focus-group=""><button id="near" data-box="0,0"></button><button id="chosen" data-group-entry="" data-box="0,100"></button></div>',
  );
  focus('a');
  moveFocus('left');
  expect(focused()).toBe('chosen');
});

it('does not leave an open dialog', () => {
  place(
    '<button id="out" data-box="200,0"></button><div data-focus-scope=""><button id="in" data-box="0,0"></button></div>',
  );
  focus('in');
  expect(moveFocus('right')).toBe(false);
  expect(focused()).toBe('in');
});

it('scrolls just enough to show the item, with its heading', () => {
  place(
    '<div id="y" data-scroll="y"><section data-scroll-section="" id="section"><div id="x" data-scroll="x"><button id="item"></button></div></section></div>',
  );
  const set = (id: string, rect: DOMRect) => {
    const element = document.getElementById(id) as HTMLElement;
    element.getBoundingClientRect = () => rect;
    return element;
  };
  const vertical = set('y', box(0, 100, 1000, 500));
  const horizontal = set('x', box(0, 700, 1000, 100));
  set('section', box(0, 650, 1000, 150));
  const item = set('item', box(1100, 700, 200, 100));
  reveal(item);
  expect(horizontal.scrollLeft).toBe(380);
  // Not 200, which would be enough: the heading of the section goes to the top.
  expect(vertical.scrollTop).toBe(550);
  vertical.scrollTop = 200;
  set('section', box(0, 50, 1000, 150));
  set('item', box(20, 100, 200, 100));
  reveal(item);
  expect(horizontal.scrollLeft).toBe(320);
  expect(vertical.scrollTop).toBe(150);
});

it('puts the start of an element at the top of its area, going up or down', () => {
  place(
    '<div id="area" data-scroll="y" data-box="0,100"><section id="below" data-box="0,700"></section><section id="above" data-box="0,-250"></section></div>',
  );
  const area = document.getElementById('area') as HTMLElement;
  const below = document.getElementById('below') as HTMLElement;
  const above = document.getElementById('above') as HTMLElement;
  area.scrollTop = 400;
  alignTop(below);
  expect(area.scrollTop).toBe(1000);
  area.scrollTop = 400;
  alignTop(above);
  expect(area.scrollTop).toBe(50);
});

it('leaves everything in place when there is no area that goes up and down', () => {
  place(
    '<div id="row" data-scroll="x" data-box="0,100"><i id="item" data-box="0,700"></i></div><div id="alone" data-scroll="y" data-box="0,300"></div>',
  );
  const row = document.getElementById('row') as HTMLElement;
  const alone = document.getElementById('alone') as HTMLElement;
  alignTop(document.getElementById('item') as HTMLElement);
  // An area is not inside itself.
  alignTop(alone);
  expect([row.scrollTop, alone.scrollTop]).toEqual([0, 0]);
});
