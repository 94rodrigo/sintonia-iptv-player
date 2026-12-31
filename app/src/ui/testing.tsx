import { configure, fireEvent, render, screen } from '@testing-library/react';
import { StrictMode } from 'react';
import { I18nextProvider } from 'react-i18next';
import { vi } from 'vitest';
import { createI18n } from '../i18n';
import type { OpenPairing } from '../platform/pairing';
import { stubMedia } from '../player/testing';
import type { Lists } from '../state/lists';
import { Subtitles } from '../state/subtitles';
import { App } from './App';
import type { Route } from './navigation';

// A whole import may take more than the usual second when the computer is busy.
configure({ asyncUtilTimeout: 3000 });

/** A copy of the app without the key of the provider. */
export const noSubtitles = () =>
  new Subtitles({ key: '', version: '0', openStore: () => Promise.reject(new Error()) });

/** StrictMode as in main.tsx: it mounts effects twice and exposes missing cleanups. */
export async function open(
  lists: Lists,
  start?: Route,
  openPairing: OpenPairing = () => {
    throw new Error('nothing to pair with here');
  },
  subtitles = noSubtitles(),
) {
  // jsdom has no player. A test that cares about it brings its own.
  if (!vi.isMockFunction(HTMLMediaElement.prototype.load)) stubMedia(() => ({ picture: 100 }));
  const i18n = await createI18n('en');
  render(
    <StrictMode>
      <I18nextProvider i18n={i18n}>
        <App
          lists={lists}
          subtitles={subtitles}
          openPairing={openPairing}
          {...(start && { start })}
        />
      </I18nextProvider>
    </StrictMode>,
  );
}

/** jsdom has no layout: without this, every item would count as hidden. */
export const showEverything = () =>
  vi
    .spyOn(Element.prototype, 'getClientRects')
    .mockReturnValue([new DOMRect()] as unknown as DOMRectList);

export const focused = () => document.activeElement as HTMLElement;

/** A short press. With `repeat`, the key is still down. */
export function press(keyCode: number, { repeat = false } = {}) {
  fireEvent.keyDown(focused(), { keyCode, repeat });
  if (!repeat) fireEvent.keyUp(focused(), { keyCode });
}

export const button = (name: string | RegExp) => screen.getByRole('button', { name });
export const field = (label: string) => screen.getByLabelText((text) => text.startsWith(label));
export const type = (label: string, value: string) =>
  fireEvent.change(field(label), { target: { value } });

/** OK on a button, as the remote does it: the button has the focus. */
export function choose(element: HTMLElement) {
  element.focus();
  fireEvent.click(element);
}

let pointer = 0;
/** Every move is to another place, or it would not count as a move. */
export const pointAt = (element: Element) => {
  pointer += 1;
  fireEvent.mouseMove(element, { clientX: pointer });
};
