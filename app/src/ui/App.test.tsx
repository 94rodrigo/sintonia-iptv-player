import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { I18nextProvider } from 'react-i18next';
import { createI18n } from '../i18n';
import en from '../i18n/en.json';
import ptBR from '../i18n/pt-BR.json';
import { KEY } from '../platform/keys';
import { App } from './App';

// StrictMode as in main.tsx: it mounts effects twice and exposes missing cleanups.
beforeEach(async () => {
  const i18n = await createI18n('en');
  render(
    <StrictMode>
      <I18nextProvider i18n={i18n}>
        <App />
      </I18nextProvider>
    </StrictMode>,
  );
});

afterEach(() => {
  cleanup();
  delete window.webOSSystem;
});

it('starts with the focus on the only action', () => {
  expect(document.activeElement).toBe(screen.getByRole('button'));
});

it('switches the language both ways and keeps the focus', async () => {
  fireEvent.click(screen.getByRole('button'));
  await screen.findByText(ptBR.app.tagline);
  expect(document.activeElement).toBe(screen.getByRole('button'));
  fireEvent.click(screen.getByRole('button'));
  await screen.findByText(en.app.tagline);
});

it('hands Back over to the system', () => {
  const platformBack = vi.fn();
  window.webOSSystem = { platformBack };
  fireEvent.keyDown(window, { keyCode: KEY.back });
  expect(platformBack).toHaveBeenCalledOnce();
});

it('hands Back over only once after switching the language', async () => {
  const platformBack = vi.fn();
  window.webOSSystem = { platformBack };
  fireEvent.click(screen.getByRole('button'));
  await screen.findByText(ptBR.app.tagline);
  fireEvent.keyDown(screen.getByRole('button'), { keyCode: KEY.back });
  expect(platformBack).toHaveBeenCalledOnce();
});

it('does not leave on the other remote keys', () => {
  const platformBack = vi.fn();
  window.webOSSystem = { platformBack };
  for (const keyCode of [KEY.left, KEY.up, KEY.right, KEY.down, KEY.ok]) {
    fireEvent.keyDown(screen.getByRole('button'), { keyCode });
  }
  expect(platformBack).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(screen.getByRole('button'));
});

it('stays on the screen when Back has nowhere to go', () => {
  fireEvent.keyDown(window, { keyCode: KEY.back });
  expect(screen.getByRole('heading').textContent).toBe(en.app.name);
  expect(document.activeElement).toBe(screen.getByRole('button'));
});

it('moves the focus to the button under the pointer', () => {
  const button = screen.getByRole('button');
  button.blur();
  fireEvent.mouseEnter(button);
  expect(document.activeElement).toBe(button);
});

it('brings a lost focus back on the next arrow', () => {
  const button = screen.getByRole('button');
  button.blur();
  expect(document.activeElement).toBe(document.body);
  fireEvent.keyDown(document.body, { keyCode: KEY.down });
  expect(document.activeElement).toBe(button);
});

it('marks the button with the language of its own text', async () => {
  expect(screen.getByRole('button').lang).toBe('pt-BR');
  fireEvent.click(screen.getByRole('button'));
  await screen.findByText(ptBR.app.tagline);
  expect(screen.getByRole('button').lang).toBe('en');
});

it('stops handling Back after it closes', () => {
  const platformBack = vi.fn();
  window.webOSSystem = { platformBack };
  cleanup();
  fireEvent.keyDown(window, { keyCode: KEY.back });
  expect(platformBack).not.toHaveBeenCalled();
});
