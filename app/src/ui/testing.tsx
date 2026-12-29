import { fireEvent, render, screen } from '@testing-library/react';
import { StrictMode } from 'react';
import { I18nextProvider } from 'react-i18next';
import { vi } from 'vitest';
import { createI18n } from '../i18n';
import type { OpenPairing } from '../platform/pairing';
import { stubMedia } from '../player/testing';
import { Lists } from '../state/lists';
import { ListsProvider } from '../state/ListsContext';
import { App } from './App';
import { DemoApp } from './demo/DemoApp';
import { useInput } from './focus/useInput';
import { NavigationProvider, type Route } from './navigation';

/** StrictMode as in main.tsx: it mounts effects twice and exposes missing cleanups. */
export async function open(
  lists: Lists,
  start?: Route,
  openPairing: OpenPairing = () => {
    throw new Error('nothing to pair with here');
  },
) {
  // jsdom has no player. A test that cares about it brings its own.
  if (!vi.isMockFunction(HTMLMediaElement.prototype.load)) stubMedia(() => ({ picture: 100 }));
  const i18n = await createI18n('en');
  render(
    <StrictMode>
      <I18nextProvider i18n={i18n}>
        <App lists={lists} openPairing={openPairing} {...(start && { start })} />
      </I18nextProvider>
    </StrictMode>,
  );
}

function Demo({ lists, start }: { lists: Lists; start: Route }) {
  useInput();
  return (
    <ListsProvider lists={lists}>
      <NavigationProvider start={{ screen: 'demo' }}>
        <DemoApp start={start} />
      </NavigationProvider>
    </ListsProvider>
  );
}

/** The mockup of the next versions, without a storage behind it. */
export async function openDemo(start: Route) {
  const i18n = await createI18n('en');
  const lists = new Lists(() => new Promise(() => undefined));
  render(
    <StrictMode>
      <I18nextProvider i18n={i18n}>
        <Demo lists={lists} start={start} />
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
