import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import en from '../i18n/en.json';
import ptBR from '../i18n/pt-BR.json';
import { KEY } from '../platform/keys';
import { FAVORITES } from './demo/content';
import { button, field, focused, open, pointAt, press, showEverything, type } from './testing';

beforeEach(() => {
  showEverything();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
  delete window.webOSSystem;
});

it('starts by asking for the language, on the current one', async () => {
  await open();
  expect(focused()).toBe(screen.getByRole('radio', { name: en.language.en }));
});

it('switches the language and goes on', async () => {
  await open();
  fireEvent.click(screen.getByRole('radio', { name: ptBR.language['pt-BR'] }));
  await screen.findByText(ptBR.method.title);
  expect(focused().textContent).toContain(ptBR.method.computer);
  expect(document.documentElement.lang).toBe('pt-BR');
});

it('goes back one screen at a time and returns to the same item', async () => {
  await open({ screen: 'method' });
  const option = screen.getByRole('button', { name: new RegExp(en.method.tv) });
  option.focus();
  fireEvent.click(option);
  screen.getByText(en.profile.new);
  press(KEY.back);
  expect(focused().textContent).toContain(en.method.tv);
});

it('hands Back over to the system once at the first screen', async () => {
  const platformBack = vi.fn();
  window.webOSSystem = { platformBack };
  await open({ screen: 'home' });
  press(KEY.back);
  press(KEY.back, { repeat: true });
  expect(platformBack).toHaveBeenCalledOnce();
});

it('returns to Home from any section', async () => {
  const platformBack = vi.fn();
  window.webOSSystem = { platformBack };
  await open({ screen: 'home' });
  fireEvent.click(button(en.menu.movies));
  fireEvent.click(button(en.menu.settings));
  press(KEY.back);
  screen.getByRole('heading', { name: en.menu.home });
  expect(platformBack).not.toHaveBeenCalled();
});

it('returns to the same channel after watching it', async () => {
  await open({ screen: 'live' });
  for (let step = 0; step < 6; step += 1) press(KEY.down);
  const selected = () => screen.getAllByRole('option', { selected: true })[1]?.textContent;
  const before = selected();
  press(KEY.ok);
  screen.getByRole('group', { name: en.player.dial });
  press(KEY.back);
  expect(selected()).toBe(before);
  expect(focused().getAttribute('role')).toBe('listbox');
});

it('keeps the focus inside a panel and gives it back on close', async () => {
  await open({ screen: 'settings' });
  const opener = button(new RegExp(en.settings.language));
  opener.focus();
  fireEvent.click(opener);
  const panel = screen.getByRole('dialog', { name: en.settings.language });
  expect(panel.contains(focused())).toBe(true);
  press(KEY.back);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(focused()).toBe(opener);
});

it('asks before dropping what was typed', async () => {
  await open({ screen: 'profiles' });
  fireEvent.click(button(en.profiles.add));
  fireEvent.click(screen.getByText(en.method.tv));
  type(en.profile.name, 'Den');
  press(KEY.back);
  const question = screen.getByRole('dialog', { name: en.profile.leaveTitle });
  press(KEY.back);
  expect(question.isConnected).toBe(false);
  screen.getByText(en.profile.new);
});

it('shows what is missing instead of saving', async () => {
  await open({ screen: 'profile', id: null });
  fireEvent.click(button(en.common.save));
  expect(screen.getAllByText(en.profile.required)).toHaveLength(4);
});

it('fills in an Xtream account from a get.php address', async () => {
  await open({ screen: 'profile', id: 'viagem' });
  type(en.profile.listAddress, 'http://tv.example.com:8080/get.php?username=ana&password=mar');
  fireEvent.click(button(en.profile.useXtream));
  screen.getByDisplayValue('http://tv.example.com:8080');
  screen.getByDisplayValue('ana');
  expect(screen.getByDisplayValue('mar').getAttribute('type')).toBe('password');
});

it('deletes a list only after the confirmation, which starts on Cancel', async () => {
  await open({ screen: 'profiles' });
  fireEvent.click(screen.getByText('Viagem'));
  fireEvent.click(button(new RegExp(en.profile.edit)));
  fireEvent.click(button(en.profile.remove));
  expect(focused().textContent).toBe(en.common.cancel);
  fireEvent.click(within(screen.getByRole('dialog')).getByText(en.profile.removeConfirm));
  screen.getByText(en.profiles.title);
  expect(screen.queryByText('Viagem')).toBeNull();
});

it('opens the keyboard only on OK and closes it before going back', async () => {
  await open({ screen: 'search' });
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
  await open({ screen: 'search' });
  press(KEY.ok, { repeat: false });
  press(KEY.ok, { repeat: true });
  expect(focused()).toBe(field(en.search.field));
});

it('leaves the field on the next key when the TV closes its keyboard', async () => {
  await open({ screen: 'search' });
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
  await open({ screen: 'search' });
  type(en.search.field, 'NOTICIAS');
  screen.getByText('Praça Notícias');
});

it('hides the controls, and the first key only brings them back', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  await open({ screen: 'watch', kind: 'movie', id: 0 });
  button(en.player.pause);
  act(() => void vi.advanceTimersByTime(7000));
  expect(screen.queryByRole('button', { name: en.player.pause })).toBeNull();
  expect(focused()).not.toBe(document.body);
  press(KEY.up);
  button(en.player.pause);
});

it('says when a channel fails and offers a way out', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  await open({ screen: 'watch-live', channel: 4 });
  act(() => void vi.advanceTimersByTime(1000));
  screen.getByText(en.errors.unavailable.title);
  expect(focused().textContent).toBe(en.common.retry);
  press(KEY.up);
  act(() => void vi.advanceTimersByTime(1000));
  expect(screen.queryByText(en.errors.unavailable.title)).toBeNull();
  expect(focused()).not.toBe(document.body);
});

it('brings a lost focus back on the next arrow', async () => {
  await open({ screen: 'settings' });
  const before = focused();
  before.blur();
  expect(focused()).toBe(document.body);
  press(KEY.down);
  expect(focused()).toBe(before);
});

it('sets up from the computer, from the code to Home', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  await open({ screen: 'method' });
  fireEvent.click(button(new RegExp(en.method.computer)));
  screen.getByRole('img', { name: en.pair.qr });
  fireEvent.click(button(en.mock.simulate));
  const question = screen.getByRole('dialog', { name: en.pair.received });
  expect(question.textContent).not.toContain('exemplo');
  fireEvent.click(button(en.pair.reject));
  expect(question.isConnected).toBe(false);
  fireEvent.click(button(en.mock.simulate));
  fireEvent.click(button(en.pair.confirm));
  for (let step = 0; step < 30; step += 1) act(() => void vi.advanceTimersByTime(130));
  screen.getByText('8,412 channels');
  expect(focused()).toBe(button(en.importing.start));
  fireEvent.click(focused());
  expect(focused()).toBe(button(en.home.watchChannel));
});

it('can leave the pairing for the remote', async () => {
  await open({ screen: 'pair' });
  fireEvent.click(button(en.pair.useRemote));
  screen.getByText(en.profile.new);
});

it('resumes the last channel and a movie from Home', async () => {
  await open({ screen: 'home' });
  press(KEY.ok);
  fireEvent.click(focused());
  screen.getByRole('group', { name: en.player.dial });
  press(KEY.back);
  fireEvent.click(button(/A ilha de agosto/));
  expect(screen.getByRole('slider').getAttribute('aria-valuetext')).toBe('1:11:00');
  press(KEY.back);
  fireEvent.click(button(/^Praça Notícias/));
  screen.getByRole('group', { name: en.player.dial });
  press(KEY.back);
  fireEvent.click(button(en.home.openGuide));
  screen.getByRole('heading', { name: en.menu.live });
});

it('goes from the menu back to where the user was', async () => {
  await open({ screen: 'settings' });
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

it('adds and removes favorites, down to an empty list with a way out', async () => {
  await open({ screen: 'live' });
  fireEvent.click(button(en.common.unfavorite));
  fireEvent.click(button(en.common.favorite));
  button(en.common.unfavorite);
  fireEvent.click(button(en.live.watch));
  screen.getByRole('group', { name: en.player.dial });
  press(KEY.back);
  screen.getByRole('listbox', { name: en.common.categories }).focus();
  press(KEY.up);
  expect(screen.getAllByRole('option', { selected: true })[0]?.textContent).toBe(
    en.common.favorites,
  );
  for (let left = 5; left > 0; left -= 1) fireEvent.click(button(en.common.unfavorite));
  screen.getByText(en.live.emptyFavorites);
});

it('opens a movie, watches it and offers to continue', async () => {
  await open({ screen: 'movies' });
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
  await open({ screen: 'series' });
  screen.getByRole('listbox', { name: en.common.categories }).focus();
  press(KEY.up);
  screen.getByText(en.title.emptyFavorites);
});

it('changes the season and plays an episode', async () => {
  await open({ screen: 'title', kind: 'series', id: 3 });
  fireEvent.click(screen.getByRole('radio', { name: 'Season 2' }));
  fireEvent.click(button(/S2 E1/));
  screen.getByText('S2 E1');
});

it('plays and pauses with the remote keys', async () => {
  await open({ screen: 'watch', kind: 'movie', id: 0 });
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
  await open({ screen: 'watch', kind: 'movie', id: 0 });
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
  await open({ screen: 'settings' });
  fireEvent.click(button(new RegExp(en.settings.subtitles)));
  const sample = () => screen.getByText(en.subtitles.preview).parentElement?.className;
  fireEvent.click(button(new RegExp(`^${en.subtitles.size}`)));
  fireEvent.click(button(new RegExp(`^${en.subtitles.color}`)));
  fireEvent.click(button(new RegExp(`^${en.subtitles.background}`)));
  expect(sample()).toBe('subtitle subtitle--large subtitle--yellow subtitle--solid');
});

it('chooses the audio and the channel from the player', async () => {
  await open({ screen: 'watch-live', channel: 0 });
  fireEvent.click(button(en.player.audio));
  const original = screen.getByRole('radio', { name: en.player.audioTracks.original });
  fireEvent.click(original);
  expect(original.getAttribute('aria-checked')).toBe('true');
  press(KEY.back);
  fireEvent.click(button(en.player.channelList));
  press(KEY.down);
  press(KEY.ok);
  expect(screen.queryByRole('dialog')).toBeNull();
  screen.getByText(/Hora Certa$/, { selector: '[role=status] *' });
});

it('goes around from the first channel to the last one', async () => {
  await open({ screen: 'watch-live', channel: 0 });
  press(KEY.channelDown);
  screen.getByText('Regional 400');
});

it('shows every message in the gallery', async () => {
  await open({ screen: 'settings' });
  fireEvent.click(button(new RegExp(en.mock.gallery)));
  for (const [title, detail] of [
    [en.gallery.loading, en.common.loading],
    [en.gallery.empty, en.live.emptyFavoritesDetail],
    [en.errors.expired.title, en.errors.expired.detail],
    [en.errors.format.title, en.errors.format.detail],
  ] as const) {
    pointAt(screen.getByRole('radio', { name: title }));
    screen.getAllByText(detail);
  }
});

it('saves the edited list and tests the connection', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  await open({ screen: 'profiles' });
  fireEvent.click(screen.getByText('Viagem'));
  fireEvent.click(button(new RegExp(en.profiles.use)));
  fireEvent.click(screen.getByText('Viagem'));
  fireEvent.click(button(new RegExp(en.profile.edit)));
  fireEvent.click(button(new RegExp(en.profile.refresh)));
  screen.getByText(en.profile.refreshes.opening);
  fireEvent.click(button(en.profile.test));
  screen.getByText(en.profile.testing);
  act(() => void vi.advanceTimersByTime(1700));
  screen.getByText(en.profile.listWorks);
  type(en.profile.name, 'Praia');
  fireEvent.click(button(en.common.save));
  expect(screen.getByText('Praia').closest('button')?.textContent).toContain(en.profiles.default);
});

it('finds movies and series, or says that nothing was found', async () => {
  await open({ screen: 'search' });
  type(en.search.field, 'xyz');
  screen.getByText('Nothing found for “xyz”');
  type(en.search.field, 'farol');
  const results = screen.getAllByRole('button', { name: /farol/ });
  fireEvent.click(results[0] as HTMLElement);
  button(en.title.watch);
});

it('survives a change of the subtitles in a movie already started', async () => {
  await open({ screen: 'watch', kind: 'movie', id: 7 });
  fireEvent.click(button(en.player.subtitles));
  fireEvent.click(button(new RegExp(`^${en.subtitles.size}`)));
  screen.getByText(en.subtitles.sizes.large);
  expect(screen.getByRole('slider').getAttribute('aria-valuetext')).toBe('42:00');
});

it('starts with an empty Home after the first setup, and fills it with use', async () => {
  await open();
  fireEvent.click(screen.getByRole('radio', { name: en.language.en }));
  fireEvent.click(await screen.findByRole('button', { name: new RegExp(en.method.computer) }));
  fireEvent.click(button(en.mock.simulate));
  fireEvent.click(button(en.pair.confirm));
  fireEvent.click(
    await screen.findByRole('button', { name: en.importing.start }, { timeout: 8000 }),
  );
  screen.getByText(en.home.firstTitle);
  expect(focused()).toBe(button(en.home.openGuide));
  fireEvent.click(focused());
  press(KEY.ok);
  press(KEY.back);
  press(KEY.back);
  button(en.home.watchChannel);
  expect(screen.queryByText(en.home.firstTitle)).toBeNull();
}, 15_000);

it('goes through a few values with the arrows and leaves at the ends', async () => {
  await open({ screen: 'settings' });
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
  await open({ screen: 'title', kind: 'series', id: 12 });
  expect(focused().textContent).toBe('Continue S1 E4');
  fireEvent.click(focused());
  expect(screen.getByRole('slider').getAttribute('aria-valuetext')).toBe('25:00');
});

it('keeps to the category while changing channels', async () => {
  await open({ screen: 'watch-live', channel: 5, category: FAVORITES });
  press(KEY.up);
  fireEvent.click(button(en.player.channelList));
  const panel = screen.getByRole('dialog', { name: en.common.favorites });
  expect(within(panel).getAllByRole('option')).toHaveLength(5);
  expect(within(panel).getByRole('option', { selected: true }).textContent).toMatch(/^10/);
});
