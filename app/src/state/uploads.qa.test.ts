import { beforeEach, expect, it, vi } from 'vitest';
import type { Library } from '../data/library';
import { readSetting } from '../data/settings';
import { m3uProfile } from '../data/testing';
import { Failure, type FailureCode } from '../domain/failure';
import { Lists } from './lists';

const arquivo = m3uProfile('', { id: 'arquivo', type: 'file' });
const sala = m3uProfile('https://tv.example.com/a.m3u', { id: 'sala' });

interface Pending {
  /** What the TV read so far. */
  tell: (received: number) => void;
  finish: () => void;
  fail: (code: FailureCode) => void;
}

/** A library whose imports end when the test says so, even after a cancel. */
async function setup() {
  const pending: Pending[] = [];
  const fake = {
    close: vi.fn(),
    prepareStreams: vi.fn(),
    saveProfile: () => Promise.resolve(),
    marks: () => Promise.resolve([]),
    guide: () => Promise.resolve(null),
    manifests: () => Promise.resolve([]),
    profiles: () => Promise.resolve([arquivo, sala]),
    defaultProfile: () => Promise.resolve(sala.id),
    catalog: () => Promise.resolve(null),
    importCatalog: (
      { id }: { id: string },
      { onProgress }: { onProgress: (progress: unknown) => void },
    ) =>
      new Promise((resolve, reject) => {
        const categories = { channels: [], movies: [], series: [] };
        pending.push({
          tell: (received) => onProgress({ received }),
          finish: () =>
            resolve({ profile: id, generation: 1, updatedAt: 1, guide: '', categories }),
          fail: (code) => reject(new Failure(code)),
        });
      }),
  };
  const lists = new Lists(() => Promise.resolve(fake as unknown as Library));
  await lists.start();
  const upload = { address: 'http://127.0.0.1:1/file', size: 100, close: vi.fn() };
  lists.offerFile('arquivo', upload);
  const result = lists.update('arquivo').then(
    () => 'done',
    (error: unknown) => (error as Failure).code,
  );
  return { lists, pending: pending as [Pending], upload, result };
}

beforeEach(() => localStorage.clear());

it('keeps the phone until the last byte is saved', async () => {
  const { lists, pending, upload, result } = await setup();
  [0, 50, 100].forEach(pending[0].tell);
  // The same list, asked for again, and one that is not on its way.
  void lists.update('arquivo');
  lists.cancel('sala');
  await lists.save({ ...arquivo, name: 'Família' });
  expect(upload.close).not.toHaveBeenCalled();
  pending[0].finish();
  expect(await result).toBe('done');
  expect(upload.close).toHaveBeenCalledOnce();
});

it.each([
  ['unavailable', 'interrupted'],
  ['timeout', 'interrupted'],
  ['storage', 'storage'],
  ['empty', 'empty'],
] as const)('lets go of the phone once after a failure: %s', async (code, told) => {
  const { lists, pending, upload, result } = await setup();
  pending[0].fail(code);
  expect(await result).toBe(told);
  lists.cancel('arquivo');
  expect(upload.close).toHaveBeenCalledOnce();
  expect(lists.getState()).toMatchObject({ importing: null, failures: { arquivo: told } });
});

it.each(['finish', 'fail'] as const)(
  'lets go at once and only once when the import still ends after a cancel: %s',
  async (end) => {
    const { lists, pending, upload, result } = await setup();
    lists.cancel('arquivo');
    lists.cancel('arquivo');
    expect(upload.close).toHaveBeenCalledOnce();
    pending[0].tell(100);
    expect(lists.getState().importing).toBeNull();
    pending[0][end]('cancelled');
    await result;
    expect(upload.close).toHaveBeenCalledOnce();
    expect(lists.getState()).toMatchObject({ importing: null, failures: {}, interrupted: [] });
    expect(readSetting('unfinished')).toBeNull();
  },
);
