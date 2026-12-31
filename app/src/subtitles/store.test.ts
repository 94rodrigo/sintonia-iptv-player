import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NO_SESSION } from './opensubtitles';
import type { Hit } from './provider';
import { SubtitleStore } from './store';

const hit = (id: string): Hit => ({
  provider: 'opensubtitles',
  id,
  language: 'pt-BR',
  release: '',
  downloads: null,
  forDeaf: false,
  automatic: false,
  exact: false,
});

let store: SubtitleStore;
let number = 0;
beforeEach(async () => {
  number += 1;
  store = await SubtitleStore.open(`subtitles-${number}`);
});

describe('SubtitleStore', () => {
  it('gives back the text as it was', async () => {
    expect(await store.file(hit('1'), 'a')).toBeNull();
    await store.saveFile(hit('1'), 'Ação 你好', 'a');
    expect(await store.file(hit('1'), 'a')).toBe('Ação 你好');
    expect(await store.savedKeys()).toEqual(['opensubtitles 1']);
  });

  it('lets go of the oldest ones', async () => {
    const now = vi.spyOn(Date, 'now');
    for (let index = 0; index < 63; index += 1) {
      now.mockReturnValue(1000 - index);
      await store.saveFile(hit(String(index)), 'a', 'a');
    }
    expect(await store.savedKeys()).toHaveLength(60);
    // The last one saved here is the oldest by the clock.
    expect(await store.file(hit('62'), 'a')).toBeNull();
    expect(await store.file(hit('0'), 'a')).toBe('a');
  });

  it('remembers the choice of each title, until its list is gone', async () => {
    const choice = { title: 'a film', list: 'a', hit: hit('1'), delay: 1.5, isOff: false };
    await store.saveChoice(choice);
    await store.saveChoice({ ...choice, title: 'b film', list: 'b' });
    expect(await store.choice('a film')).toMatchObject(choice);
    await store.keepLists(['a']);
    expect(await store.choice('b film')).toBeNull();
  });

  it('keeps what is used, and lets go of what takes too much room', async () => {
    const now = vi.spyOn(Date, 'now');
    for (let index = 0; index < 60; index += 1) {
      now.mockReturnValue(1000 + index);
      await store.saveFile(hit(String(index)), 'a', 'a');
    }
    now.mockReturnValue(2000);
    await store.file(hit('0'), 'a');
    now.mockReturnValue(3000);
    await store.saveFile(hit('new'), 'a', 'a');
    expect(await store.file(hit('0'), 'a')).toBe('a');
    expect(await store.file(hit('1'), 'a')).toBeNull();
    // Letters without any order, which do not get smaller.
    const noise = (seed: number) => {
      let state = seed;
      return Array.from({ length: 1_600_000 }, () => {
        state = (state * 48271) % 2147483647;
        return String.fromCharCode(33 + (state % 90));
      }).join('');
    };
    for (const id of [1, 2, 3, 4]) {
      now.mockReturnValue(4000 + id);
      await store.saveFile(hit(`large ${id}`), noise(id), 'a');
    }
    const kept = await store.savedKeys();
    expect(kept).toEqual([
      'opensubtitles large 2',
      'opensubtitles large 3',
      'opensubtitles large 4',
    ]);
  });

  it('forgets the files of the lists that are gone, unless another one uses them', async () => {
    await store.saveFile(hit('1'), 'a', 'b');
    await store.saveFile(hit('2'), 'a', 'b');
    await store.saveFile(hit('3'), 'a', 'a');
    await store.saveChoice({ title: 'x', list: 'a', hit: hit('1'), delay: 0, isOff: false });
    await store.keepLists(['a']);
    expect(await store.savedKeys()).toEqual(['opensubtitles 1', 'opensubtitles 3']);
  });

  it('keeps the session', async () => {
    expect(await store.session()).toBeNull();
    await store.saveSession({ ...NO_SESSION, username: 'ana' });
    expect((await store.session())?.username).toBe('ana');
  });
});
