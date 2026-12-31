import { act, cleanup, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Library } from '../data/library';
import { writeSetting } from '../data/settings';
import { m3uProfile } from '../data/testing';
import en from '../i18n/en.json';
import { KEY } from '../platform/keys';
import { Lists } from '../state/lists';
import { button, field, focused, open, press, showEverything, type } from './testing';

const sala = m3uProfile('https://tv.example.com/a.m3u', { id: 'sala', name: 'Sala' });

beforeEach(() => {
  showEverything();
  localStorage.clear();
  writeSetting('language', 'en');
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function openForm() {
  const fake = {
    close: vi.fn(),
    prepareStreams: vi.fn(),
    giveWay: vi.fn(),
    marks: () => Promise.resolve([]),
    guide: () => Promise.resolve(null),
    manifests: () => Promise.resolve([]),
    profiles: () => Promise.resolve([sala]),
    defaultProfile: () => Promise.resolve(sala.id),
    catalog: () => Promise.resolve(null),
  };
  await open(new Lists(() => Promise.resolve(fake as unknown as Library)), {
    screen: 'profile',
    id: 'sala',
  });
  await screen.findByRole('heading', { name: en.profile.edit });
}
const question = () => screen.queryByRole('dialog', { name: en.profile.leaveTitle });

it('asks, and goes back to the form, as many times as Back is pressed', async () => {
  const platformBack = vi.fn();
  vi.stubGlobal('webOSSystem', { platformBack });
  await openForm();
  type(en.profile.name, 'Quarto');
  // The arrows rest on the box. Inside the input, Back only leaves the keyboard.
  const box = field(en.profile.name).parentElement as HTMLElement;
  box.focus();
  for (let time = 0; time < 5; time += 1) {
    press(KEY.back);
    expect(question()).not.toBeNull();
    expect(focused()).toBe(button(en.profile.keepEditing));
    press(KEY.back);
    expect(question()).toBeNull();
    expect(focused()).toBe(box);
  }
  // Nothing is left to lose, so the form does not hold the key any more.
  type(en.profile.name, 'Sala');
  press(KEY.back);
  expect(question()).toBeNull();
  expect(platformBack).toHaveBeenCalledOnce();
});

it('answers Back in the order of what is drawn, right after each change', async () => {
  await openForm();
  type(en.profile.name, 'Quarto');
  const seen: boolean[] = [];
  let wasOpen = false;
  const watcher = new MutationObserver(() => {
    const isOpen = question() !== null;
    if (isOpen === wasOpen) return;
    wasOpen = isOpen;
    seen.push(isOpen);
    if (seen.length < 6) press(KEY.back);
  });
  watcher.observe(document.body, { childList: true, subtree: true });
  press(KEY.back);
  await vi.waitFor(() => expect(seen).toEqual([true, false, true, false, true, false]));
  watcher.disconnect();
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  screen.getByRole('heading', { name: en.profile.edit });
});
