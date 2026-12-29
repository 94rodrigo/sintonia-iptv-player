import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import en from '../../i18n/en.json';
import { KEY } from '../../platform/keys';
import {
  button,
  choose,
  focused,
  openDemo,
  pointAt,
  press,
  showEverything,
  type,
} from '../testing';

beforeEach(() => {
  showEverything();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
  delete window.webOSSystem;
});

it.each(['.*+?^${}()|[]\\', '<b>x</b> {{query}} $t(menu.home)', '😀', '%E0%A4%A'])(
  'searches for %s as plain text',
  async (query) => {
    await openDemo({ screen: 'search' });
    type(en.search.field, query);
    screen.getByText(`Nothing found for “${query}”`);
  },
);

it('does not search for blank text', async () => {
  await openDemo({ screen: 'search' });
  type(en.search.field, '   ');
  expect(screen.queryByText(/^Nothing found/)).toBeNull();
  expect(screen.queryByText('Regional 001')).toBeNull();
});

it('leaves the player while still tuning, after changing channels in a hurry', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const problem = vi.spyOn(console, 'error');
  await openDemo({ screen: 'live' });
  const list = focused();
  press(KEY.ok);
  for (let step = 0; step < 40; step += 1) press(step % 3 ? KEY.channelUp : KEY.channelDown);
  press(KEY.back);
  act(() => void vi.advanceTimersByTime(10_000));
  expect(list.isConnected).toBe(false);
  expect(focused()).toBe(screen.getByRole('listbox', { name: en.live.channels }));
  expect(problem).not.toHaveBeenCalled();
});

it('gives the focus back to the controls, which wait for the panel to close', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  await openDemo({ screen: 'watch', kind: 'movie', id: 0 });
  choose(button(en.player.audio));
  act(() => void vi.advanceTimersByTime(20_000));
  press(KEY.back);
  expect(focused()).toBe(button(en.player.audio));
  act(() => void vi.advanceTimersByTime(7000));
  expect(screen.queryByRole('button', { name: en.player.audio })).toBeNull();
  expect(focused()).not.toBe(document.body);
});

const stage = () => document.querySelector<HTMLElement>('.stage') as HTMLElement;
const tuneIn = () => act(() => void vi.advanceTimersByTime(1000));

it('keeps the focus on the controls after a click on the picture', async () => {
  await openDemo({ screen: 'watch', kind: 'movie', id: 0 });
  if (fireEvent.mouseDown(stage())) stage().focus();
  expect(focused()).not.toBe(stage());
});

it('leaves the focus in the panel when the channel behind it fails', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  await openDemo({ screen: 'watch-live', channel: 4 });
  choose(button(en.player.audio));
  tuneIn();
  expect(screen.getByRole('dialog').contains(focused())).toBe(true);
});

it('does not let the pointer take the focus from behind a panel', async () => {
  await openDemo({ screen: 'watch-live', channel: 0 });
  choose(button(en.player.channelList));
  pointAt(button(en.player.audio));
  expect(screen.getByRole('dialog').contains(focused())).toBe(true);
});

it('keeps the focus after removing the last favorite', async () => {
  await openDemo({ screen: 'live' });
  screen.getByRole('listbox', { name: en.common.categories }).focus();
  press(KEY.up);
  for (let left = 5; left > 0; left -= 1) choose(button(en.common.unfavorite));
  await waitFor(() => expect(focused()).not.toBe(document.body));
});

it('opens the channel list on the channel that is playing', async () => {
  await openDemo({ screen: 'watch-live', channel: 0 });
  choose(button(en.player.channelList));
  press(KEY.down);
  press(KEY.ok);
  for (let step = 0; step < 5; step += 1) press(KEY.channelUp);
  choose(button(en.player.channelList));
  expect(
    within(screen.getByRole('dialog')).getByRole('option', { selected: true }).textContent,
  ).toMatch(/^7/);
});

it('shows the active item of a list that got shorter', async () => {
  await openDemo({ screen: 'live' });
  const channels = () => screen.getByRole('listbox', { name: en.live.channels });
  for (let step = 0; step < 20; step += 1) {
    const add = screen.queryByRole('button', { name: en.common.favorite });
    if (add) fireEvent.click(add);
    channels().focus();
    press(KEY.down);
  }
  screen.getByRole('listbox', { name: en.common.categories }).focus();
  press(KEY.up);
  channels().focus();
  for (let step = 0; step < 30; step += 1) press(KEY.down);
  for (let step = 0; step < 14; step += 1) fireEvent.click(button(en.common.unfavorite));
  expect(within(channels()).queryAllByRole('option', { selected: true })).toHaveLength(1);
});

it('does not land on the menu when the list became empty', async () => {
  await openDemo({ screen: 'live' });
  screen.getByRole('listbox', { name: en.common.categories }).focus();
  press(KEY.up);
  for (let left = 4; left > 0; left -= 1) choose(button(en.common.unfavorite));
  screen.getByRole('listbox', { name: en.live.channels }).focus();
  press(KEY.ok);
  choose(button(en.common.unfavorite));
  press(KEY.back);
  screen.getByText(en.live.emptyFavorites);
  expect(focused().closest('nav')).toBeNull();
});

it('pauses with a panel open', async () => {
  await openDemo({ screen: 'watch', kind: 'movie', id: 0 });
  choose(button(en.player.subtitles));
  press(KEY.pause);
  button(en.player.play);
});

it('does not offer to continue a movie seen to the end', async () => {
  await openDemo({ screen: 'title', kind: 'movie', id: 0 });
  fireEvent.click(button(en.title.watch));
  screen.getByRole('slider').focus();
  for (let step = 0; step < 200; step += 1) press(KEY.right, { repeat: true });
  press(KEY.back);
  expect(screen.queryByRole('button', { name: /^Continue from/ })).toBeNull();
});

it('changes the details only when the pointer rests on a channel', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  await openDemo({ screen: 'live' });
  const list = screen.getByRole('listbox', { name: en.live.channels });
  const rows = within(list).getAllByRole('option');
  const selected = () => within(list).getByRole('option', { selected: true });
  const title = () => screen.getAllByRole('heading', { level: 2 })[0]?.textContent;
  const before = title();
  pointAt(rows[2] as HTMLElement);
  expect(selected()).toBe(rows[2]);
  act(() => void vi.advanceTimersByTime(100));
  pointAt(button(en.live.watch));
  act(() => void vi.advanceTimersByTime(1000));
  expect(title()).toBe(before);
  expect(selected()).toBe(rows[0]);
  pointAt(rows[2] as HTMLElement);
  act(() => void vi.advanceTimersByTime(400));
  expect(title()).not.toBe(before);
});

it('shows nothing beside an episode seen to the end', async () => {
  await openDemo({ screen: 'title', kind: 'series', id: 12 });
  fireEvent.click(focused());
  screen.getByRole('slider').focus();
  for (let step = 0; step < 200; step += 1) press(KEY.right, { repeat: true });
  press(KEY.back);
  expect(button(/S1 E4/).textContent).toMatch(/ min$/);
});

it('keeps the timing in place, without a subtitle to adjust', async () => {
  await openDemo({ screen: 'watch', kind: 'movie', id: 0 });
  choose(button(en.player.subtitles));
  choose(screen.getByRole('radio', { name: en.subtitles.off }));
  screen.getByText(en.subtitles.noTrack);
  expect((button(en.subtitles.earlier) as HTMLButtonElement).disabled).toBe(true);
});
