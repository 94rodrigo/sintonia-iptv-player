import 'fake-indexeddb/auto';
import { afterEach, expect, it, vi } from 'vitest';
import { Library } from '../data/library';
import { localWorker, xtreamProfile } from '../data/testing';
import { resumeOf } from '../domain/marks';
import { Lists } from './lists';

afterEach(() => vi.unstubAllGlobals());

const json = (body: unknown) => new Response(JSON.stringify(body));
const PAGE = {
  info: {},
  episodes: {
    1: [
      { id: '11', episode_num: 1 },
      { id: '12', episode_num: 2 },
    ],
  },
};

it.each([false, true])(
  'offers the next episode, which came late, with an update meanwhile: %s',
  async (updates) => {
    localStorage.clear();
    let answer: (() => void) | null = null;
    let isSlow = false;
    vi.stubGlobal('fetch', async (address: string) => {
      const action = new URL(address).searchParams.get('action');
      if (action === 'get_series_info') {
        if (isSlow) await new Promise<void>((resolve) => (answer = resolve));
        return json(PAGE);
      }
      if (action === null) return json({ user_info: { auth: 1, status: 'Active' } });
      if (action === 'get_series') {
        return json([{ series_id: 9, name: 'Novela', category_id: '1' }]);
      }
      if (action.endsWith('categories')) return json([{ category_id: '1', category_name: 'G' }]);
      return json([{ stream_id: 1, name: 'X', category_id: '1' }]);
    });
    const profile = xtreamProfile('https://panel.example.com', { id: 'painel' });
    const library = await Library.open({
      name: `next-${updates}`,
      createWorker: localWorker,
      openProxy: () => Promise.reject(new Error('no service')),
    });
    await library.saveProfile(profile);
    await library.importCatalog(profile);
    const lists = new Lists(() => Promise.resolve(library));
    await lists.start();
    const [item] = (await lists.getState().catalog?.items('series', null, 0, 1)) ?? [];
    if (!item) throw new Error('no series');
    const { episodes } = await lists.titles.seriesPage(item);
    // As when the app opens: nothing is remembered.
    await lists.titles.refresh();
    isSlow = true;
    lists.titles.noteProgress(
      {
        list: 'painel',
        kind: 'series',
        item,
        origin: { category: null, index: 0, generation: 1 },
        episode: episodes[0] ?? null,
      },
      { position: 100, duration: 100 },
    );
    await vi.waitFor(() => expect(answer).not.toBeNull());
    if (updates) await lists.update('painel');
    (answer as (() => void) | null)?.();
    await vi.waitFor(() => {
      const [mark] = lists.getState().marks.watched;
      expect(mark && resumeOf(mark)?.episode?.id).toBe('12');
    });
    library.close();
  },
);
