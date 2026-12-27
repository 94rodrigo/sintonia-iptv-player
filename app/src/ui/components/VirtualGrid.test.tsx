import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { KEY } from '../../platform/keys';
import { NavigationProvider } from '../navigation';
import { VirtualGrid } from './VirtualGrid';

const onSelect = vi.fn();
const onActive = vi.fn();

function show(count: number, columns = 1, chosen?: number) {
  render(
    <NavigationProvider start={{ screen: 'home' }}>
      <VirtualGrid
        name="test"
        label="test"
        count={count}
        columns={columns}
        rowHeight={100}
        visibleRows={5}
        restingRow={2}
        {...(chosen !== undefined && { chosen, onActive })}
        renderItem={(index) => `item ${index}`}
        onSelect={onSelect}
      />
    </NavigationProvider>,
  );
}
const list = () => screen.getByRole('listbox');
const active = () => screen.queryByRole('option', { selected: true })?.textContent;
const press = (keyCode: number, times = 1) => {
  let handled = true;
  for (let step = 0; step < times; step += 1) handled = !fireEvent.keyDown(list(), { keyCode });
  return handled;
};

const item = (index: number) => screen.getByText(`item ${index}`);

beforeEach(() => {
  onSelect.mockClear();
  onActive.mockClear();
});
afterEach(cleanup);

it('draws only what can be seen, even with 50 thousand items', () => {
  show(50_000);
  press(KEY.down, 500);
  expect(active()).toBe('item 500');
  expect(screen.getAllByRole('option').length).toBeLessThan(10);
});

it('lets the arrow leave only at the edges', () => {
  show(3);
  expect(press(KEY.up)).toBe(false);
  expect(press(KEY.down, 2)).toBe(true);
  expect(press(KEY.down)).toBe(false);
  expect(press(KEY.left)).toBe(false);
  expect(active()).toBe('item 2');
});

it('moves over rows and columns, down to a shorter last row', () => {
  show(7, 5);
  press(KEY.right, 4);
  expect(press(KEY.right)).toBe(false);
  press(KEY.down);
  expect(active()).toBe('item 6');
  press(KEY.up);
  expect(active()).toBe('item 1');
});

it('jumps a page with the channel keys and stops at the ends', () => {
  show(12);
  press(KEY.channelDown);
  expect(active()).toBe('item 5');
  press(KEY.channelDown, 5);
  expect(active()).toBe('item 11');
  press(KEY.channelUp, 5);
  expect(active()).toBe('item 0');
});

it('selects once while OK is held', () => {
  show(3);
  press(KEY.ok);
  fireEvent.keyDown(list(), { keyCode: KEY.ok, repeat: true });
  expect(onSelect).toHaveBeenCalledExactlyOnceWith(0);
});

it('is harmless when empty', () => {
  show(0);
  press(KEY.down);
  press(KEY.up);
  expect(screen.queryAllByRole('option')).toHaveLength(0);
});

it('slides with the wheel and keeps the active item in sight', () => {
  show(20);
  for (let step = 0; step < 3; step += 1) fireEvent.wheel(list(), { deltaY: 100 });
  expect(active()).toBe('item 3');
  fireEvent.wheel(list(), { deltaY: -100 });
  expect(active()).toBe('item 3');
});

it('lights the item under the pointer and selects it on click', () => {
  show(20);
  fireEvent.mouseMove(item(3));
  expect(active()).toBe('item 3');
  expect(onSelect).not.toHaveBeenCalled();
  fireEvent.click(item(4));
  expect(onSelect).toHaveBeenCalledExactlyOnceWith(4);
});

it('lets the pointer cross a list that changes what is beside it', () => {
  show(20, 1, 0);
  fireEvent.mouseMove(item(3));
  expect(active()).toBe('item 3');
  fireEvent.wheel(list(), { deltaY: 100 });
  expect(onActive).not.toHaveBeenCalled();
  fireEvent.blur(list());
  expect(active()).toBe('item 0');
});
