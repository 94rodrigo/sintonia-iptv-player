import { expect, it } from 'vitest';
import { detectLanguage } from './language';

it.each([
  ['pt-BR', 'pt-BR'],
  ['pt_br', 'pt-BR'],
  ['pt', 'pt-BR'],
  ['PT-BR', 'pt-BR'],
  ['pt_BR.UTF-8', 'pt-BR'],
  ['pt-PT', 'en'],
  ['en-US', 'en'],
  ['es-ES', 'en'],
  ['ptx', 'en'],
  ['not a language', 'en'],
  ['', 'en'],
  [undefined, 'en'],
])('maps TV language %s to %s', (tvLanguage, expected) => {
  expect(detectLanguage(tvLanguage)).toBe(expected);
});
