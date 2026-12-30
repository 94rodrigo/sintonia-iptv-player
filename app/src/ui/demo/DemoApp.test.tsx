import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import en from '../../i18n/en.json';
import { KEY } from '../../platform/keys';
import { button, choose, focused, openDemo, press, showEverything } from '../testing';

const FIRST_LINE = 'Você trouxe a lanterna?';

beforeEach(async () => {
  showEverything();
  await openDemo();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it('hides the controls, and the first key only brings them back', () => {
  cleanup();
  vi.useFakeTimers({ shouldAdvanceTime: true });
  return openDemo().then(() => {
    button(en.player.pause);
    act(() => void vi.advanceTimersByTime(7000));
    expect(screen.queryByRole('button', { name: en.player.pause })).toBeNull();
    expect(focused()).not.toBe(document.body);
    press(KEY.up);
    button(en.player.pause);
  });
});

it('chooses, delays and turns off the subtitle', () => {
  screen.getByText(FIRST_LINE);
  fireEvent.click(button(en.player.subtitles));
  screen.getByText(en.subtitles.credit);
  fireEvent.click(button(en.subtitles.later));
  screen.getByText('0.5 s later');
  expect(screen.queryByText(FIRST_LINE)).toBeNull();
  fireEvent.click(button(en.subtitles.earlier));
  fireEvent.click(button(en.subtitles.earlier));
  screen.getByText('0.5 s earlier');
  fireEvent.click(screen.getByRole('radio', { name: /HDTV/ }));
  screen.getByText(/still download 4 subtitles/);
  screen.getByText(en.subtitles.inSync);
  fireEvent.click(screen.getByRole('radio', { name: en.subtitles.off }));
  expect(screen.queryByText(FIRST_LINE)).toBeNull();
  screen.getByText(en.subtitles.noTrack);
  expect((button(en.subtitles.earlier) as HTMLButtonElement).disabled).toBe(true);
});

it('changes how subtitles look and shows it at once', () => {
  fireEvent.click(button(en.player.subtitles));
  for (const name of [en.subtitles.size, en.subtitles.color, en.subtitles.background]) {
    fireEvent.click(button(new RegExp(`^${name}`)));
  }
  expect(screen.getByText(FIRST_LINE).parentElement?.className).toBe(
    'subtitle subtitle--large subtitle--yellow subtitle--solid',
  );
});

it('goes through a few values with the arrows and leaves at the ends', () => {
  fireEvent.click(button(en.player.subtitles));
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

it('pauses with a panel open, and gives the focus back when it closes', () => {
  choose(button(en.player.subtitles));
  expect(screen.getByRole('dialog').contains(focused())).toBe(true);
  press(KEY.pause);
  button(en.player.play);
  press(KEY.back);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(focused()).toBe(button(en.player.subtitles));
});
