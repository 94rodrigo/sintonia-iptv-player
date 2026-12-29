import { beforeEach, expect, it, vi } from 'vitest';
import type { Library } from '../data/library';
import { readSetting } from '../data/settings';
import { m3uProfile } from '../data/testing';
import { Failure } from '../domain/failure';
import type { Profile } from '../domain/profile';
import { Lists } from './lists';

const arquivo = m3uProfile('', { id: 'arquivo', type: 'file' });
const sala = m3uProfile('https://tv.example.com/a.m3u', { id: 'sala' });

interface Pending {
  source: string | null;
  signal: AbortSignal;
  finish: () => void;
}

/** A library whose imports end when the test says so. */
async function setup() {
  let kept: Profile[] = [arquivo, sala];
  const pending: Pending[] = [];
  const categories = { channels: [], movies: [], series: [] };
  const fake = {
    manifests: () => Promise.resolve([]),
    profiles: () => Promise.resolve(kept),
    defaultProfile: () => Promise.resolve(sala.id),
    catalog: () => Promise.resolve(null),
    removeProfile: (id: string) => {
      kept = kept.filter((profile) => profile.id !== id);
      return Promise.resolve();
    },
    importCatalog: (
      profile: Profile,
      { source, signal }: { source: string | null; signal: AbortSignal },
    ) =>
      new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(new Failure('cancelled')));
        const manifest = { profile: profile.id, generation: 1, updatedAt: 1, categories };
        pending.push({ source, signal, finish: () => resolve(manifest) });
      }),
  };
  const lists = new Lists(() => Promise.resolve(fake as unknown as Library));
  await lists.start();
  return { lists, pending };
}

const uploadOf = (name: string) => ({ address: `http://127.0.0.1:1/${name}`, close: vi.fn() });
const codeOf = (error: unknown) => (error as Failure).code;

beforeEach(() => localStorage.clear());

it('reads the new file when the old one of the same list is still being read', async () => {
  const { lists, pending } = await setup();
  const [wrong, right] = [uploadOf('wrong'), uploadOf('right')];
  lists.offerFile('arquivo', wrong);
  lists.update('arquivo').catch(() => undefined);
  // The user notices the mistake, and confirms another file at the TV.
  lists.offerFile('arquivo', right);
  lists.update('arquivo').catch(() => undefined);
  pending[0]?.finish();
  await vi.waitFor(() => expect(wrong.close).toHaveBeenCalled());
  expect(pending.map(({ source }) => source)).toEqual([wrong.address, right.address]);
});

it('gives up the update of another list for the file that is arriving', async () => {
  const { lists, pending } = await setup();
  const other = lists.update('sala').catch(codeOf);
  const upload = uploadOf('file');
  lists.offerFile('arquivo', upload);
  const file = lists.update('arquivo');
  expect(await other).toBe('cancelled');
  expect(upload.close).not.toHaveBeenCalled();
  expect(lists.getState()).toMatchObject({ importing: { profile: 'arquivo' }, failures: {} });
  // Nothing that the app starts by itself takes its place.
  lists.refresh();
  lists.retry({ online: true });
  expect(pending).toHaveLength(2);
  pending[1]?.finish();
  await file;
  expect(upload.close).toHaveBeenCalledOnce();
  expect(readSetting('unfinished')).toBeNull();
});

it('lets go of the phone when the list is deleted while its file arrives', async () => {
  const { lists, pending } = await setup();
  const upload = uploadOf('file');
  lists.offerFile('arquivo', upload);
  const update = lists.update('arquivo').catch(codeOf);
  await lists.remove('arquivo');
  expect(await update).toBe('cancelled');
  expect(pending[0]?.signal.aborted).toBe(true);
  expect(upload.close).toHaveBeenCalledOnce();
  expect(lists.getState()).toMatchObject({ importing: null, failures: {}, interrupted: [] });
  expect(readSetting('unfinished')).toBeNull();
});

it('starts a file again right after the user cancelled the first', async () => {
  const { lists, pending } = await setup();
  const [first, second] = [uploadOf('first'), uploadOf('second')];
  lists.offerFile('arquivo', first);
  const cancelled = lists.update('arquivo').catch(codeOf);
  lists.cancel('arquivo');
  lists.offerFile('arquivo', second);
  const again = lists.update('arquivo');
  expect(await cancelled).toBe('cancelled');
  expect(first.close).toHaveBeenCalledOnce();
  expect(second.close).not.toHaveBeenCalled();
  // The end of the first erases nothing of the second.
  expect(lists.getState().importing).toEqual({ profile: 'arquivo', progress: null });
  expect(readSetting('unfinished')).toContain('arquivo');
  pending[1]?.finish();
  await again;
  expect(second.close).toHaveBeenCalledOnce();
});
