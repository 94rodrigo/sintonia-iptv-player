import { beforeEach, expect, it, vi } from 'vitest';
import type { Library } from '../data/library';
import { readSetting, writeSetting } from '../data/settings';
import { m3uProfile } from '../data/testing';
import { Failure } from '../domain/failure';
import type { Profile } from '../domain/profile';
import { countOf, Lists } from './lists';

const HOUR = 3_600_000;
const sala = m3uProfile('https://tv.example.com/a.m3u', { id: 'sala' });
const casa = m3uProfile('https://tv.example.com/b.m3u', { id: 'casa' });

interface Pending {
  profile: Profile;
  signal: AbortSignal;
  finish: () => void;
  fail: (error: unknown) => void;
}

const manifest = (profile: string, generation: number, updatedAt = Date.now()) => ({
  profile,
  generation,
  updatedAt,
  guide: '',
  categories: {
    channels: [
      { id: 'a', name: 'A', count: 2 },
      { id: 'b', name: 'B', count: 3 },
    ],
    movies: [],
    series: [],
  },
});

/** A library whose downloads end when the test says so. */
function setup(profiles: Profile[] = [sala, casa], updatedAt: number | null = Date.now()) {
  const pending: Pending[] = [];
  let kept = [...profiles];
  let chosen = profiles[0]?.id ?? null;
  const generations = new Map(updatedAt === null ? [] : profiles.map(({ id }) => [id, 1]));
  const opened: { close: ReturnType<typeof vi.fn> }[] = [];
  const fake = {
    close: vi.fn(),
    prepareStreams: vi.fn(),
    marks: () => Promise.resolve([]),
    guide: () => Promise.resolve(null),
    manifests: () =>
      Promise.resolve([...generations].map(([id, n]) => manifest(id, n, updatedAt ?? 0))),
    profiles: () => Promise.resolve(kept),
    defaultProfile: () => Promise.resolve(chosen),
    setDefaultProfile: (id: string) => Promise.resolve(void (chosen = id)),
    saveProfile: (profile: Profile) => Promise.resolve(void kept.push(profile)),
    removeProfile: vi.fn((id: string) => {
      kept = kept.filter((profile) => profile.id !== id);
      if (chosen === id) chosen = kept[0]?.id ?? null;
      return Promise.resolve();
    }),
    catalog: (id: string) => {
      const generation = generations.get(id);
      if (generation === undefined) return Promise.resolve(null);
      const reader = { manifest: manifest(id, generation), close: vi.fn() };
      opened.push(reader);
      return Promise.resolve(reader);
    },
    importCatalog: (profile: Profile, { signal }: { signal: AbortSignal }) =>
      new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(new Failure('cancelled')));
        pending.push({
          profile,
          signal,
          finish: () => {
            const next = (generations.get(profile.id) ?? 0) + 1;
            generations.set(profile.id, next);
            resolve(manifest(profile.id, next));
          },
          fail: reject,
        });
      }),
  };
  const lists = new Lists(() => Promise.resolve(fake as unknown as Library));
  return { lists, pending, opened, fake };
}

beforeEach(() => localStorage.clear());

it('counts the items of all categories', () => {
  const { categories } = manifest('a', 1);
  expect(countOf({ categories } as never, 'channels')).toBe(5);
  expect(countOf({ categories } as never, 'series')).toBe(0);
});

it('gives the same download to whoever asks again, and tells the listeners', async () => {
  const { lists, pending, opened } = setup();
  await lists.start();
  const listener = vi.fn();
  const stop = lists.subscribe(listener);
  const first = lists.update('sala');
  expect(lists.update('sala')).toBe(first);
  expect(lists.getState().importing).toEqual({ profile: 'sala', progress: null });
  pending[0]?.finish();
  await first;
  expect(lists.getState().importing).toBeNull();
  expect(lists.getState().catalog?.manifest.generation).toBe(2);
  expect(opened[0]?.close).toHaveBeenCalled();
  expect(listener).toHaveBeenCalled();
  listener.mockClear();
  stop();
  await lists.use('casa');
  expect(listener).not.toHaveBeenCalled();
});

it('gives up a list for the other one that the user asked for', async () => {
  const { lists, pending } = setup();
  await lists.start();
  const first = lists.update('sala').catch((error: Failure) => error.code);
  const second = lists.update('casa');
  expect(await first).toBe('cancelled');
  // The end of the first one does not erase what belongs to the second.
  expect(lists.getState()).toMatchObject({ importing: { profile: 'casa' }, failures: {} });
  expect(readSetting('unfinished')).toContain('casa');
  pending[1]?.finish();
  await second;
  expect(readSetting('unfinished')).toBeNull();
});

it('keeps the reason of a failure until an update works', async () => {
  const { lists, pending } = setup();
  await lists.start();
  const failed = lists.update('sala').catch((error: Failure) => error.code);
  pending[0]?.fail(new Failure('timeout'));
  expect(await failed).toBe('timeout');
  expect(lists.getState().failures).toEqual({ sala: 'timeout' });
  const again = lists.update('sala');
  pending[1]?.finish();
  await again;
  expect(lists.getState().failures).toEqual({});
  await expect(lists.update('nenhuma')).rejects.toMatchObject({ code: 'unknown' });
});

it('waits ten minutes before it tries by itself again', async () => {
  const { lists, pending } = setup([sala], Date.now() - 25 * HOUR);
  await lists.start();
  lists.refresh();
  expect(pending).toHaveLength(1);
  pending[0]?.fail(new Failure('offline'));
  await vi.waitFor(() => expect(lists.getState().importing).toBeNull());
  lists.refresh();
  expect(pending).toHaveLength(1);
  lists.refresh({ now: Date.now() + HOUR / 5 });
  expect(pending).toHaveLength(2);
  lists.cancel('sala');
});

it('tries again a minute after the network failed, and then more slowly', async () => {
  const { lists, pending } = setup([sala]);
  await lists.start();
  lists.retry({ online: true });
  expect(pending).toEqual([]);
  const failAs = async (code: 'offline' | 'credentials') => {
    pending[pending.length - 1]?.fail(new Failure(code));
    await vi.waitFor(() => expect(lists.getState().importing).toBeNull());
  };
  lists.update('sala').catch(() => undefined);
  await failAs('offline');
  lists.retry();
  expect(pending).toHaveLength(1);
  lists.retry({ now: Date.now() + 61_000 });
  expect(pending).toHaveLength(2);
  await failAs('offline');
  lists.retry({ now: Date.now() + 61_000 });
  expect(pending).toHaveLength(2);
  lists.retry({ online: true });
  expect(pending).toHaveLength(3);
  // Another try does not fix a password.
  await failAs('credentials');
  lists.retry({ online: true });
  expect(pending).toHaveLength(3);
});

it('leaves an update that did not finish for the next day', async () => {
  writeSetting('unfinished', `${Date.now()} sala`);
  const { lists, pending } = setup([sala], Date.now() - 48 * HOUR);
  await lists.start();
  expect(lists.getState().interrupted).toEqual(['sala']);
  lists.refresh();
  expect(pending).toEqual([]);
  lists.refresh({ now: Date.now() + 25 * HOUR });
  expect(pending).toHaveLength(1);
  lists.cancel('sala');
});

it('downloads each time it opens, but not at every return', async () => {
  const { lists, pending } = setup([{ ...sala, refresh: 'opening' }]);
  await lists.start();
  lists.refresh({ returning: true });
  expect(pending).toEqual([]);
  lists.refresh({ returning: true, now: Date.now() + 2 * HOUR });
  expect(pending).toHaveLength(1);
  lists.cancel('sala');
});

it('stops the download of a list that is deleted', async () => {
  const { lists, pending } = setup();
  await lists.start();
  const update = lists.update('sala').catch((error: Failure) => error.code);
  await lists.remove('sala');
  expect(await update).toBe('cancelled');
  expect(pending[0]?.signal.aborted).toBe(true);
  expect(lists.getState()).toMatchObject({ current: 'casa', importing: null, failures: {} });
  expect(lists.getState().summaries).not.toHaveProperty('sala');
});

it('says that a list was not deleted only when it is still there', async () => {
  const { lists, fake } = setup();
  await lists.start();
  fake.removeProfile.mockRejectedValueOnce(new Error('blocked'));
  await expect(lists.remove('sala')).rejects.toMatchObject({ name: 'Failure' });
  expect(lists.getState().current).toBe('sala');
});

it('can open again after a failure, and only then', async () => {
  const { fake } = setup();
  const openLibrary = vi.fn().mockRejectedValueOnce(new Error('blocked')).mockResolvedValue(fake);
  const lists = new Lists(openLibrary);
  await lists.start();
  expect(lists.getState().status).toBe('failed');
  await expect(lists.save(sala)).rejects.toMatchObject({ code: 'storage' });
  await lists.start();
  await lists.start();
  expect(lists.getState().status).toBe('ready');
  expect(openLibrary).toHaveBeenCalledTimes(2);
});

const arquivo = m3uProfile('', { id: 'arquivo', type: 'file' });

it('imports a file once, and never by itself', async () => {
  const { lists, pending } = setup([arquivo], null);
  await lists.start();
  lists.refresh();
  expect(pending).toHaveLength(0);
  await expect(lists.update('arquivo')).rejects.toMatchObject({ code: 'interrupted' });
  const upload = { address: 'http://127.0.0.1:1/x', close: vi.fn() };
  lists.offerFile('arquivo', upload);
  const first = lists.update('arquivo');
  // The screen may ask twice for the same one.
  expect(lists.update('arquivo')).toBe(first);
  pending[0]?.fail(new Failure('timeout'));
  await expect(first).rejects.toMatchObject({ code: 'interrupted' });
  expect(upload.close).toHaveBeenCalledOnce();
  expect(lists.getState().failures).toEqual({ arquivo: 'interrupted' });
  // There is nowhere to ask for it again.
  lists.retry({ online: true, now: Date.now() + HOUR });
  expect(pending).toHaveLength(1);
});

it('closes the file that nobody is going to read', async () => {
  const { lists, pending } = setup([arquivo, sala]);
  await lists.start();
  const uploads = [1, 2].map((n) => ({ address: `http://127.0.0.1:${n}/x`, close: vi.fn() }));
  uploads.forEach((upload) => lists.offerFile('arquivo', upload));
  expect(uploads[0]?.close).toHaveBeenCalledOnce();
  const update = lists.update('arquivo');
  lists.cancel('arquivo');
  await expect(update).rejects.toMatchObject({ code: 'cancelled' });
  expect(uploads[1]?.close).toHaveBeenCalledOnce();
  expect(pending).toHaveLength(1);
});
