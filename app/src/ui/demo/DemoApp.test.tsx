import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import en from '../../i18n/en.json';
import { KEY } from '../../platform/keys';
import {
  button,
  choose,
  field,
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

it('keeps the focus inside a panel and gives it back on close', async () => {
  await openDemo({ screen: 'settings' });
  const opener = button(new RegExp(en.settings.subtitles));
  opener.focus();
  fireEvent.click(opener);
  const panel = screen.getByRole('dialog', { name: en.settings.subtitles });
  expect(panel.contains(focused())).toBe(true);
  press(KEY.back);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(focused()).toBe(opener);
});

it('opens the keyboard only on OK and closes it before going back', async () => {
  await openDemo({ screen: 'search' });
  const input = field(en.search.field);
  const box = focused();
  expect(box).not.toBe(input);
  press(KEY.ok);
  expect(focused()).toBe(input);
  press(KEY.left);
  expect(focused()).toBe(input);
  press(KEY.back);
  expect(focused()).toBe(box);
  press(KEY.ok);
  press(KEY.ok);
  expect(focused()).toBe(box);
  screen.getByRole('heading', { name: en.menu.search });
});

it('keeps the field open while OK is held', async () => {
  await openDemo({ screen: 'search' });
  press(KEY.ok, { repeat: false });
  press(KEY.ok, { repeat: true });
  expect(focused()).toBe(field(en.search.field));
});

it('leaves the field on the next key when the TV closes its keyboard', async () => {
  await openDemo({ screen: 'search' });
  const box = focused();
  const closeKeyboard = () =>
    document.dispatchEvent(
      new CustomEvent('keyboardStateChange', { detail: { visibility: false } }),
    );
  press(KEY.ok);
  closeKeyboard();
  expect(focused()).toBe(field(en.search.field));
  press(KEY.left);
  expect(focused()).not.toBe(field(en.search.field));
  box.focus();
  press(KEY.ok);
  closeKeyboard();
  press(KEY.ok);
  expect(focused()).toBe(field(en.search.field));
});

it('searches without caring for accents', async () => {
  await openDemo({ screen: 'search' });
  type(en.search.field, 'NOTICIAS');
  screen.getByText('Praça Notícias');
});

it('hides the controls, and the first key only brings them back', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  await openDemo({ screen: 'watch', kind: 'movie', id: 0 });
  button(en.player.pause);
  act(() => void vi.advanceTimersByTime(7000));
  expect(screen.queryByRole('button', { name: en.player.pause })).toBeNull();
  expect(focused()).not.toBe(document.body);
  press(KEY.up);
  button(en.player.pause);
});

it('brings a lost focus back on the next arrow', async () => {
  await openDemo({ screen: 'settings' });
  const before = focused();
  before.blur();
  expect(focused()).toBe(document.body);
  press(KEY.down);
  expect(focused()).toBe(before);
});

it('resumes a movie from Home, and sends live TV to the real app', async () => {
  await openDemo({ screen: 'home' });
  press(KEY.ok);
  fireEvent.click(focused());
  screen.getByText(en.mock.liveReady);
  choose(button(en.common.back));
  fireEvent.click(button(/A ilha de agosto/));
  expect(screen.getByRole('slider').getAttribute('aria-valuetext')).toBe('1:11:00');
  press(KEY.back);
  fireEvent.click(button(/^Praça Notícias/));
  screen.getByText(en.mock.liveReady);
  press(KEY.back);
  fireEvent.click(button(en.home.openGuide));
  screen.getByText(en.mock.liveReady);
});

it('chooses the audio of a movie', async () => {
  await openDemo({ screen: 'watch', kind: 'movie', id: 0 });
  fireEvent.click(button(en.player.audio));
  const original = screen.getByRole('radio', { name: en.player.audioTracks.original });
  fireEvent.click(original);
  expect(original.getAttribute('aria-checked')).toBe('true');
});

it('goes from the menu back to where the user was', async () => {
  await openDemo({ screen: 'settings' });
  const before = focused();
  const item = button(en.menu.search);
  pointAt(item);
  expect(focused()).toBe(item);
  press(KEY.right);
  expect(focused()).toBe(before);
  pointAt(item);
  press(KEY.back);
  expect(focused()).toBe(before);
  pointAt(item);
  fireEvent.mouseLeave(screen.getByRole('navigation'));
  expect(focused()).toBe(before);
});

it('opens a movie, watches it and offers to continue', async () => {
  await openDemo({ screen: 'movies' });
  press(KEY.right);
  press(KEY.ok);
  fireEvent.click(button(en.common.favorite));
  button(en.common.unfavorite);
  fireEvent.click(button(en.title.watch));
  const slider = screen.getByRole('slider');
  slider.focus();
  for (let step = 0; step < 6; step += 1) press(KEY.right);
  expect(slider.getAttribute('aria-valuetext')).toBe('1:00');
  press(KEY.left);
  expect(slider.getAttribute('aria-valuetext')).toBe('0:50');
  press(KEY.back);
  fireEvent.click(button(en.title.restart));
  expect(screen.getByRole('slider').getAttribute('aria-valuetext')).toBe('0:00');
});

it('says when a movie category has no favorites', async () => {
  await openDemo({ screen: 'series' });
  screen.getByRole('listbox', { name: en.common.categories }).focus();
  press(KEY.up);
  screen.getByText(en.title.emptyFavorites);
});

it('changes the season and plays an episode', async () => {
  await openDemo({ screen: 'title', kind: 'series', id: 3 });
  fireEvent.click(screen.getByRole('radio', { name: 'Season 2' }));
  fireEvent.click(button(/S2 E1/));
  screen.getByText('S2 E1');
});

it('plays and pauses with the remote keys', async () => {
  await openDemo({ screen: 'watch', kind: 'movie', id: 0 });
  const position = () => screen.getByRole('slider').getAttribute('aria-valuetext');
  screen.getByRole('slider').focus();
  press(KEY.pause);
  button(en.player.play);
  press(KEY.play);
  button(en.player.pause);
  press(KEY.ok);
  button(en.player.play);
  press(KEY.forward);
  press(KEY.forward, { repeat: true });
  expect(position()).toBe('0:40');
  press(KEY.rewind);
  expect(position()).toBe('0:30');
  fireEvent.click(button(en.player.restart));
  expect(position()).toBe('0:00');
});

it('chooses, delays and turns off the subtitle', async () => {
  await openDemo({ screen: 'watch', kind: 'movie', id: 0 });
  screen.getByText('Você trouxe a lanterna?');
  fireEvent.click(button(en.player.subtitles));
  screen.getByText(en.subtitles.credit);
  fireEvent.click(button(en.subtitles.later));
  screen.getByText('0.5 s later');
  expect(screen.queryByText('Você trouxe a lanterna?')).toBeNull();
  fireEvent.click(button(en.subtitles.earlier));
  fireEvent.click(button(en.subtitles.earlier));
  screen.getByText('0.5 s earlier');
  fireEvent.click(screen.getByRole('radio', { name: /HDTV/ }));
  screen.getByText(/still download 4 subtitles/);
  screen.getByText(en.subtitles.inSync);
  fireEvent.click(screen.getByRole('radio', { name: en.subtitles.off }));
  expect(screen.queryByText('Você trouxe a lanterna?')).toBeNull();
});

it('changes how subtitles look and shows it at once', async () => {
  await openDemo({ screen: 'settings' });
  fireEvent.click(button(new RegExp(en.settings.subtitles)));
  const sample = () => screen.getByText(en.subtitles.preview).parentElement?.className;
  fireEvent.click(button(new RegExp(`^${en.subtitles.size}`)));
  fireEvent.click(button(new RegExp(`^${en.subtitles.color}`)));
  fireEvent.click(button(new RegExp(`^${en.subtitles.background}`)));
  expect(sample()).toBe('subtitle subtitle--large subtitle--yellow subtitle--solid');
});

it('finds movies and series, or says that nothing was found', async () => {
  await openDemo({ screen: 'search' });
  type(en.search.field, 'xyz');
  screen.getByText('Nothing found for “xyz”');
  type(en.search.field, 'farol');
  const results = screen.getAllByRole('button', { name: /farol/ });
  fireEvent.click(results[0] as HTMLElement);
  button(en.title.watch);
});

it('survives a change of the subtitles in a movie already started', async () => {
  await openDemo({ screen: 'watch', kind: 'movie', id: 7 });
  fireEvent.click(button(en.player.subtitles));
  fireEvent.click(button(new RegExp(`^${en.subtitles.size}`)));
  screen.getByText(en.subtitles.sizes.large);
  expect(screen.getByRole('slider').getAttribute('aria-valuetext')).toBe('42:00');
});

it('goes through a few values with the arrows and leaves at the ends', async () => {
  await openDemo({ screen: 'settings' });
  fireEvent.click(button(new RegExp(en.settings.subtitles)));
  const size = button(new RegExp(`^${en.subtitles.size}`));
  size.focus();
  press(KEY.left);
  expect(size.textContent).toContain(en.subtitles.sizes.small);
  press(KEY.left);
  expect(size.textContent).toContain(en.subtitles.sizes.small);
  press(KEY.right);
  press(KEY.right);
  expect(size.textContent).toContain(en.subtitles.sizes.large);
});

it('takes a series up where it was left', async () => {
  await openDemo({ screen: 'title', kind: 'series', id: 12 });
  expect(focused().textContent).toBe('Continue S1 E4');
  fireEvent.click(focused());
  expect(screen.getByRole('slider').getAttribute('aria-valuetext')).toBe('25:00');
});

it('shows Home as it is before the first use', async () => {
  await openDemo({ screen: 'settings' });
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(button(en.menu.home));
  screen.getByText(en.home.firstTitle);
  screen.getByText(en.mock.tag);
});
