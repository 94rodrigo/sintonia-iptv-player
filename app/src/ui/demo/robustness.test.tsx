import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import en from '../../i18n/en.json';
import { KEY } from '../../platform/keys';
import { button, choose, focused, openDemo, press, showEverything, type } from '../testing';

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

it('keeps the focus on the controls after a click on the picture', async () => {
  await openDemo({ screen: 'watch', kind: 'movie', id: 0 });
  if (fireEvent.mouseDown(stage())) stage().focus();
  expect(focused()).not.toBe(stage());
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
