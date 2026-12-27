import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import en from '../i18n/en.json';
import ptBR from '../i18n/pt-BR.json';
import { KEY } from '../platform/keys';
import {
  button,
  choose,
  field,
  focused,
  open,
  pointAt,
  press,
  showEverything,
  type,
} from './testing';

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
    await open({ screen: 'search' });
    type(en.search.field, query);
    screen.getByText(`Nothing found for “${query}”`);
  },
);

it('does not search for blank text', async () => {
  await open({ screen: 'search' });
  type(en.search.field, '   ');
  expect(screen.queryByText(/^Nothing found/)).toBeNull();
  expect(screen.queryByText('Regional 001')).toBeNull();
});

it.each([
  'http://tv.example.com/get.php',
  'http://tv.example.com/get.php?username=ana',
  'http://tv.example.com/get.php?username=&password=',
  'http://tv.example.com:99999/get.php?username=ana&password=mar',
  'ftp://tv.example.com/get.php?username=ana&password=mar',
])('does not offer an Xtream account for %s', async (address) => {
  await open({ screen: 'profile', id: 'viagem' });
  type(en.profile.listAddress, address);
  expect(screen.queryByRole('button', { name: en.profile.useXtream })).toBeNull();
});

it('reads an account with escaped characters, in spite of spaces around the address', async () => {
  await open({ screen: 'profile', id: 'viagem' });
  type(
    en.profile.listAddress,
    '  HTTPS://tv.example.com/x/get.php?type=m3u&password=a%26b%20c&username=jo%C3%A3o  ',
  );
  fireEvent.click(button(en.profile.useXtream));
  // The folder stays: the panel answers next to the pasted file.
  screen.getByDisplayValue('https://tv.example.com/x');
  screen.getByDisplayValue('joão');
  screen.getByDisplayValue('a&b c');
});

it('refuses blank names and addresses that are not http', async () => {
  await open({ screen: 'profiles' });
  fireEvent.click(screen.getByText('Viagem'));
  fireEvent.click(button(new RegExp(en.profile.edit)));
  type(en.profile.name, '   ');
  type(en.profile.listAddress, 'file:///etc/passwd');
  fireEvent.click(button(en.common.save));
  screen.getByText(en.profile.required);
  screen.getByText(en.profile.badAddress);
});

it('leaves no list behind, with the focus on the way to add one', async () => {
  await open({ screen: 'profiles' });
  for (const name of ['Sala', 'Viagem']) {
    fireEvent.click(screen.getByText(name));
    fireEvent.click(button(new RegExp(en.profile.edit)));
    fireEvent.click(button(en.profile.remove));
    fireEvent.click(button(en.profile.removeConfirm));
  }
  screen.getByText(en.profiles.empty);
  expect(focused()).toBe(button(en.profiles.add));
});

it('goes back one level only while Back is held', async () => {
  await open({ screen: 'settings' });
  choose(button(new RegExp(en.settings.lists)));
  choose(button(/^Sala/));
  choose(button(new RegExp(en.profile.edit)));
  press(KEY.back);
  for (let step = 0; step < 10; step += 1) press(KEY.back, { repeat: true });
  screen.getByRole('heading', { name: en.profiles.title });
  expect(focused()).toBe(button(/^Sala/));
});

it('leaves the player while still tuning, after changing channels in a hurry', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const problem = vi.spyOn(console, 'error');
  await open({ screen: 'live' });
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
  await open({ screen: 'watch', kind: 'movie', id: 0 });
  choose(button(en.player.audio));
  act(() => void vi.advanceTimersByTime(20_000));
  press(KEY.back);
  expect(focused()).toBe(button(en.player.audio));
  act(() => void vi.advanceTimersByTime(7000));
  expect(screen.queryByRole('button', { name: en.player.audio })).toBeNull();
  expect(focused()).not.toBe(document.body);
});

it('changes the language in Settings without losing the place', async () => {
  await open({ screen: 'settings' });
  choose(button(new RegExp(`^${en.settings.language}`)));
  fireEvent.click(within(screen.getByRole('dialog')).getByText(en.language['pt-BR']));
  await screen.findByRole('heading', { name: ptBR.menu.settings });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(focused()).toBe(button(new RegExp(`^${ptBR.settings.language}`)));
});

const stage = () => document.querySelector<HTMLElement>('.stage') as HTMLElement;
const tuneIn = () => act(() => void vi.advanceTimersByTime(1000));

it('keeps the focus on the controls after a click on the picture', async () => {
  await open({ screen: 'watch', kind: 'movie', id: 0 });
  if (fireEvent.mouseDown(stage())) stage().focus();
  expect(focused()).not.toBe(stage());
});

it('leaves the focus in the panel when the channel behind it fails', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  await open({ screen: 'watch-live', channel: 4 });
  choose(button(en.player.audio));
  tuneIn();
  expect(screen.getByRole('dialog').contains(focused())).toBe(true);
});

it('does not let the pointer take the focus from behind a panel', async () => {
  await open({ screen: 'watch-live', channel: 0 });
  choose(button(en.player.channelList));
  pointAt(button(en.player.audio));
  expect(screen.getByRole('dialog').contains(focused())).toBe(true);
});

it('keeps the focus after choosing the list to use', async () => {
  await open({ screen: 'profiles' });
  choose(button(/^Viagem/));
  choose(button(new RegExp(en.profiles.use)));
  expect(focused()).toBe(button(/^Viagem/));
  expect(focused().textContent).toContain(en.profiles.default);
});

it('goes to the address after filling in the account', async () => {
  await open({ screen: 'profile', id: 'viagem' });
  type(en.profile.listAddress, 'http://tv.example.com/get.php?username=ana&password=mar');
  choose(button(en.profile.useXtream));
  expect(focused().dataset['focusId']).toBe('field:address');
});

it('keeps the focus after removing the last favorite', async () => {
  await open({ screen: 'live' });
  screen.getByRole('listbox', { name: en.common.categories }).focus();
  press(KEY.up);
  for (let left = 5; left > 0; left -= 1) choose(button(en.common.unfavorite));
  await waitFor(() => expect(focused()).not.toBe(document.body));
});

it('opens the channel list on the channel that is playing', async () => {
  await open({ screen: 'watch-live', channel: 0 });
  choose(button(en.player.channelList));
  press(KEY.down);
  press(KEY.ok);
  for (let step = 0; step < 5; step += 1) press(KEY.channelUp);
  choose(button(en.player.channelList));
  expect(
    within(screen.getByRole('dialog')).getByRole('option', { selected: true }).textContent,
  ).toMatch(/^7/);
});

it('finds the account in the server address too', async () => {
  await open({ screen: 'profile', id: null });
  type(en.profile.server, 'http://tv.example.com/get.php?username=ana&password=mar');
  button(en.profile.useXtream);
});

it('uses the only list there is', async () => {
  await open({ screen: 'profiles' });
  for (const name of ['Sala', 'Viagem']) {
    fireEvent.click(screen.getByText(name));
    fireEvent.click(button(new RegExp(en.profile.edit)));
    fireEvent.click(button(en.profile.remove));
    fireEvent.click(button(en.profile.removeConfirm));
  }
  fireEvent.click(button(en.profiles.add));
  fireEvent.click(button(new RegExp(en.method.tv)));
  type(en.profile.name, 'Nova');
  type(en.profile.server, 'https://tv.example.com');
  type(en.profile.username, 'ana');
  type(en.profile.password, 'mar');
  fireEvent.click(button(en.common.save));
  choose(button(en.common.cancel));
  expect(button(/^Nova/).textContent).toContain(en.profiles.default);
});

it('shows the active item of a list that got shorter', async () => {
  await open({ screen: 'live' });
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
  await open({ screen: 'live' });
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
  await open({ screen: 'watch', kind: 'movie', id: 0 });
  choose(button(en.player.subtitles));
  press(KEY.pause);
  button(en.player.play);
});

it.each(['http://a b c', 'http://?', 'http://:', 'http://tv.example.com:99999'])(
  'refuses the address %s',
  async (address) => {
    await open({ screen: 'profile', id: 'viagem' });
    type(en.profile.listAddress, address);
    fireEvent.click(button(en.common.save));
    screen.getByText(en.profile.badAddress);
  },
);

it('refuses a guide that is not http', async () => {
  await open({ screen: 'profiles' });
  fireEvent.click(screen.getByText('Viagem'));
  fireEvent.click(button(new RegExp(en.profile.edit)));
  type(en.profile.guide, 'javascript:alert(1)');
  fireEvent.click(button(en.common.save));
  screen.getByText(en.profile.edit);
});

it('refuses a blank username, and goes to it', async () => {
  await open({ screen: 'profile', id: 'sala' });
  type(en.profile.username, '   ');
  fireEvent.click(button(en.common.save));
  screen.getByText(en.profile.required);
  expect(focused().dataset['focusId']).toBe('field:username');
});

it('warns about a list address without encryption', async () => {
  await open({ screen: 'profile', id: 'viagem' });
  type(en.profile.listAddress, 'http://tv.example.com/get.php?username=ana&password=mar');
  screen.getByText(en.profile.insecure);
});

it('does not offer to continue a movie seen to the end', async () => {
  await open({ screen: 'title', kind: 'movie', id: 0 });
  fireEvent.click(button(en.title.watch));
  screen.getByRole('slider').focus();
  for (let step = 0; step < 200; step += 1) press(KEY.right, { repeat: true });
  press(KEY.back);
  expect(screen.queryByRole('button', { name: /^Continue from/ })).toBeNull();
});

it.each([KEY.back, null])(
  'returns to the list that was opened, not to the first one',
  async (key) => {
    await open({ screen: 'profiles' });
    choose(button(/^Viagem/));
    choose(button(new RegExp(en.profile.edit)));
    if (key === null) choose(button(en.common.save));
    else press(key);
    expect(focused()).toBe(button(/^Viagem/));
  },
);

it('goes to the saved list when the import is cancelled, not to the form again', async () => {
  await open({ screen: 'profile', id: null });
  type(en.profile.name, 'Praia');
  type(en.profile.server, 'tv.example.com');
  type(en.profile.username, 'ana');
  type(en.profile.password, 'mar');
  fireEvent.blur(field(en.profile.server));
  screen.getByText(en.profile.adjusted.http);
  choose(button(en.common.save));
  choose(button(en.common.cancel));
  expect(focused()).toBe(button(/^Praia/));
  press(KEY.back);
  screen.getByRole('heading', { name: en.menu.settings });
});

it('goes Home when Back is pressed after the import', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  await open({ screen: 'profiles' });
  choose(button(/^Viagem/));
  choose(button(new RegExp(en.profiles.update)));
  for (let step = 0; step < 30; step += 1) act(() => void vi.advanceTimersByTime(130));
  press(KEY.back);
  screen.getByRole('heading', { name: en.menu.home });
});

it('says which list takes over when the one in use is deleted', async () => {
  await open({ screen: 'profile', id: 'sala' });
  choose(button(en.profile.remove));
  screen.getByText('“Viagem” will be used from now on.');
});

it('changes the details only when the pointer rests on a channel', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  await open({ screen: 'live' });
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
  await open({ screen: 'title', kind: 'series', id: 12 });
  fireEvent.click(focused());
  screen.getByRole('slider').focus();
  for (let step = 0; step < 200; step += 1) press(KEY.right, { repeat: true });
  press(KEY.back);
  expect(button(/S1 E4/).textContent).toMatch(/ min$/);
});

it('keeps the timing in place, without a subtitle to adjust', async () => {
  await open({ screen: 'watch', kind: 'movie', id: 0 });
  choose(button(en.player.subtitles));
  choose(screen.getByRole('radio', { name: en.subtitles.off }));
  screen.getByText(en.subtitles.noTrack);
  expect((button(en.subtitles.earlier) as HTMLButtonElement).disabled).toBe(true);
});
