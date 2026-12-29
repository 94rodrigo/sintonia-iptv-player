import { afterEach, expect, it, vi } from 'vitest';
import { newId } from './newId';
import { readSetting, writeSetting } from './settings';

afterEach(() => vi.unstubAllGlobals());

it('keeps and deletes a value', () => {
  const kept = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (name: string) => kept.get(name) ?? null,
    setItem: (name: string, value: string) => kept.set(name, value),
    removeItem: (name: string) => kept.delete(name),
  });
  writeSetting('language', 'en');
  expect(readSetting('language')).toBe('en');
  expect([...kept.keys()]).toEqual(['sintonia:language']);
  writeSetting('language', null);
  expect(readSetting('language')).toBeNull();
});

it('goes on without a storage', () => {
  const refuse = () => {
    throw new Error('QuotaExceededError');
  };
  vi.stubGlobal('localStorage', { getItem: refuse, setItem: refuse, removeItem: refuse });
  expect(readSetting('session')).toBeNull();
  expect(() => writeSetting('session', 'x')).not.toThrow();
  expect(() => writeSetting('session', null)).not.toThrow();
});

it('gives each list an id of its own, in the order of creation', () => {
  const now = Date.UTC(2026, 11, 27);
  expect(new Set(Array.from({ length: 100 }, () => newId(now))).size).toBe(100);
  expect(newId(now) < newId(now + 1)).toBe(true);
  expect(newId(now)).toMatch(/^[\da-z]+-[\da-f]{16}$/);
});
