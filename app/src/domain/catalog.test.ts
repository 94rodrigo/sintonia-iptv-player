import { expect, it } from 'vitest';
import { CatalogBuilder, decode, encode, slice, type Channel } from './catalog';

const channel = (id: number, name = `Canal ${id}`): Channel => ({
  id: String(id),
  name,
  logo: '',
  number: id,
  guide: '',
  url: '',
});

it('reads back what it wrote, without breaking the rows', () => {
  const odd = channel(1, ' a\tb\r\nc\u2028d ');
  expect(decode.channels(encode.channels(odd))).toEqual({ ...odd, name: 'a b c d' });
  const none = { ...channel(1), number: null };
  expect(decode.channels(encode.channels(none))).toEqual(none);
  const movie = {
    id: '1',
    name: 'x',
    logo: '',
    rating: 7.5,
    year: null,
    extension: 'mkv',
    url: '',
  };
  expect(decode.movies(encode.movies(movie))).toEqual(movie);
});

/** Everything that was added comes back, by category and by position. */
it.each([
  ['one large category', 1, 2600],
  ['categories mixed with each other', 7, 5003],
  ['more small categories than fit in memory', 19_000, 45_000],
])('stores %s', (_, categories, total) => {
  const builder = new CatalogBuilder();
  const rows = new Map<number, string[]>();
  const keep = (blocks: ReturnType<CatalogBuilder['take']>) =>
    blocks.forEach((block) => rows.set(block.number, block.rows));
  builder.category('channels', 'empty', 'Empty');
  for (let i = 0; i < total; i += 1) {
    builder.add('channels', String(i % categories), channel(i), `Grupo ${i % categories}`);
    keep(builder.take());
  }
  keep(builder.finish());
  const all = builder.categories.channels;
  expect(all).toHaveLength(categories);
  expect(rows.size).toBeLessThan(total / 500 + categories + 3);
  expect(rows.size).toBeLessThan(200);
  const readRange = (start: number, count: number) =>
    slice(all, start, count).flatMap(([block, first, size]) =>
      (rows.get(block) ?? []).slice(first, first + size).map((line) => decode.channels(line)),
    );
  const everything = readRange(0, total + 50);
  expect(everything).toHaveLength(total);
  expect(new Set(everything.map(({ id }) => id)).size).toBe(total);
  expect(everything[0]?.id).toBe('0');
  expect(readRange(777, 40)).toEqual(everything.slice(777, 817));
  expect(readRange(total - 3, 40)).toEqual(everything.slice(-3));
  expect(readRange(total, 40)).toEqual([]);
});

it('refuses more groups than any real list has', () => {
  const builder = new CatalogBuilder();
  const add = () => {
    for (let i = 0; i < 30_000; i += 1) builder.category('channels', String(i), '');
  };
  expect(add).toThrow(expect.objectContaining({ code: 'too-large' }));
});

it('does not keep very long texts in memory', () => {
  const builder = new CatalogBuilder();
  let blocks = 0;
  for (let i = 0; i < 6000; i += 1) {
    builder.add('channels', String(i), { ...channel(i), url: 'x'.repeat(9000) });
    blocks += builder.take().length;
  }
  expect(blocks).toBeGreaterThan(0);
});
