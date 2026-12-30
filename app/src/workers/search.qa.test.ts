import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { createMockServer } from '../../../mock/server.mjs';
import { CatalogReader } from '../data/catalogReader';
import { Library } from '../data/library';
import type { SearchReply } from '../data/protocol';
import { listen, localWorker, m3uProfile } from '../data/testing';
import { Searching } from './search';

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let server: Awaited<ReturnType<typeof listen>>;
let library: Library;

beforeAll(async () => {
  server = await listen(createMockServer({ mediaDir: '/nowhere' }));
  library = await Library.open({
    name: 'searching',
    createWorker: localWorker,
    openProxy: () => Promise.reject(new Error('no service')),
  });
  const profile = m3uProfile(`${server.base}/list.m3u?count=500`, { id: 'a' });
  await library.saveProfile(profile);
  await library.importCatalog(profile);
});
afterAll(() => {
  library.close();
  server.close();
});

/** The first question reads slowly, as the TV does with blocks that are not in memory. */
async function askTwice(first: string, second: string): Promise<SearchReply[]> {
  const replies: SearchReply[] = [];
  const searching = new Searching('searching', 'a', (reply) => replies.push(reply));
  await searching.ask('hd');
  replies.length = 0;
  const { items } = CatalogReader.prototype;
  let isSlow = true;
  vi.spyOn(CatalogReader.prototype, 'items').mockImplementation(async function (
    this: CatalogReader<never>,
    ...given
  ) {
    if (isSlow) await pause(100);
    return items.apply(this, given) as never;
  });
  const slow = searching.ask(first);
  await pause(30);
  isSlow = false;
  await Promise.all([slow, searching.ask(second)]);
  return replies;
}

it('answers the last question whole, after one that was given up', async () => {
  const replies = await askTwice('ca', 'hd');
  const last = replies.filter((reply) => 'query' in reply && reply.query === 'hd');
  expect(last.map(({ type }) => type)).toEqual(['found', 'found', 'found', 'end']);
});

// `ask` does not look at `latest` after `read`, and the screen takes the old answer as a new search.
it('says nothing of an old question once the new one is being answered', async () => {
  const replies = await askTwice('ca', 'hd');
  const order = replies.map((reply) => ('query' in reply ? reply.query : ''));
  expect(order.lastIndexOf('ca')).toBeLessThan(order.indexOf('hd'));
});
