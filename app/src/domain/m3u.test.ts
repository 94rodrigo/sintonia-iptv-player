import { describe, expect, it } from 'vitest';
import { CatalogBuilder, decode } from './catalog';
import { entryId, m3uSorter, M3uReader, startsLikeList, type M3uEntry } from './m3u';

const HOST = 'http://tv.example.com';

function readAll(text: string, size = text.length) {
  const entries: M3uEntry[] = [];
  const reader = new M3uReader((entry) => entries.push(entry));
  for (let from = 0; from < text.length; from += size) reader.push(text.slice(from, from + size));
  reader.end();
  return { entries, ignored: reader.ignored, guide: reader.guide };
}

const LIST = `\uFEFF#EXTM3U x-tvg-url="${HOST}/a.xml,${HOST}/b.xml"\r
#EXTINF:-1 tvg-id="um.br" tvg-name="Um" tvg-logo="${HOST}/um.png" group-title="Notícias, Brasil",Canal Um, o primeiro\r
${HOST}/1\r
\r
#EXTINF:0,Sem atributos
#EXTGRP:Outros
#EXTVLCOPT:http-user-agent=x
${HOST}/2|User-Agent=x
`;

describe('M3uReader', () => {
  it.each([1, 7, 64, 10_000])('reads the attributes in pieces of %i', (size) => {
    const { entries, ignored, guide } = readAll(LIST, size);
    expect(guide).toBe(`${HOST}/a.xml`);
    expect(ignored).toBe(0);
    expect(entries).toEqual([
      {
        name: 'Canal Um, o primeiro',
        url: `${HOST}/1`,
        logo: `${HOST}/um.png`,
        guide: 'um.br',
        group: 'Notícias, Brasil',
      },
      { name: 'Sem atributos', url: `${HOST}/2`, logo: '', guide: '', group: 'Outros' },
    ]);
  });

  it('counts what is malformed and goes on', () => {
    const { entries, ignored } = readAll(
      [
        '#EXTM3U',
        '#EXTINF:-1,Sem endereço',
        '#EXTINF:-1,Bom',
        `${HOST}/1`,
        `${HOST}/sem-nome`,
        '#EXTINF:-1 tvg-id="x",',
        `${HOST}/2`,
        '#EXTINF:-1,Protocolo',
        'rtsp://tv.example.com/3',
        '#EXTINF:-1 tvg-name="aspas abertas,Nome',
        `${HOST}/4`,
        '#EXTINF:-1,Fim',
      ].join('\n'),
    );
    expect(entries.map(({ name }) => name)).toEqual(['Bom', 'Nome']);
    expect(ignored).toBe(5);
  });

  it('accepts attributes without quotes, old line breaks and no header', () => {
    const { entries } = readAll(`#EXTINF:-1 tvg-id=um group-title=G,Um\r${HOST}/1\r`);
    expect(entries).toMatchObject([{ name: 'Um', guide: 'um', group: 'G' }]);
  });

  it('drops images that come inside the list', () => {
    const { entries } = readAll(
      `#EXTM3U\n#EXTINF:-1 tvg-logo="data:image/png;base64,AAAA",Um\n${HOST}/1\n`,
    );
    expect(entries[0]?.logo).toBe('');
  });

  it.each([
    ['a web page', '<html><body>Not found</body></html>'],
    ['nothing', ' \n '],
    ['one HLS stream', '#EXTM3U\n#EXT-X-TARGETDURATION:4\n#EXTINF:4,\n1.ts'],
    ['a video', 'G'.repeat(100_000)],
  ])('refuses %s', (_, text) => {
    expect(() => readAll(text)).toThrow(expect.objectContaining({ name: 'NotAList' }));
  });
});

/** Each of these took minutes or hours with a careless pattern. */
describe('hostile lists', () => {
  const long = 1_000_000;
  it.each([
    ['a long key', `#EXTINF:-1 ${'a'.repeat(long)} ="x",Um`],
    ['letters without a value', `#EXTINF:-1 ${'a'.repeat(long)}`],
    ['many open quotes', `#EXTINF:-1 ${'a="'.repeat(long / 3)}`],
    ['a long name', `#EXTINF:-1,${' .'.repeat(long / 2)}`],
    ['many addresses of guides', `#EXTM3U url-tvg="${','.repeat(long)}"`],
  ])('reads %s in little time', (_, line) => {
    const started = performance.now();
    readAll(`#EXTM3U\n${line}\n${HOST}/1.mp4\n`);
    expect(performance.now() - started).toBeLessThan(500);
  });

  it('cuts long texts', () => {
    const text = 'x'.repeat(5000);
    const { entries } = readAll(
      `#EXTINF:-1 tvg-id="${text}" group-title="${text}",${text}\n${HOST}/1`,
    );
    expect(
      entries.map(({ name, guide, group }) => [name, guide, group].map((t) => t.length)),
    ).toEqual([[300, 300, 300]]);
  });

  it('numbers a repeated address without searching again', () => {
    const add = m3uSorter(new CatalogBuilder());
    const started = performance.now();
    for (let i = 0; i < 100_000; i += 1) {
      add({ name: `${'S1 '.repeat(90)}`, url: `${HOST}/movie/1`, logo: '', guide: '', group: '' });
    }
    expect(performance.now() - started).toBeLessThan(3000);
  });
});

describe('startsLikeList', () => {
  it.each([
    ['#EXTM3U\n#EXTINF:-1,Um', true],
    ['\uFEFF\n#extinf:-1,Um', true],
    ['#EXT', null],
    ['<!doctype html>', false],
    ['#EXTM3U\n#EXT-X-TARGETDURATION:4', false],
  ])('%j: %s', (text, expected) => {
    expect(startsLikeList(text)).toBe(expected);
  });
});

describe('m3uSorter', () => {
  function sort(entries: [name: string, url: string, group?: string][]) {
    const builder = new CatalogBuilder();
    const add = m3uSorter(builder);
    for (const [name, url, group = 'G'] of entries) add({ name, url, group, logo: '', guide: '' });
    const rows = new Map(builder.finish().map((block) => [block.number, block.rows]));
    const items = <K extends keyof typeof decode>(kind: K) =>
      builder.categories[kind].flatMap(({ parts }) =>
        parts.flatMap(([block, start, count]) =>
          (rows.get(block) ?? []).slice(start, start + count).map((line) => decode[kind](line)),
        ),
      );
    return { categories: builder.categories, items };
  }

  it('tells channels, films and episodes apart', () => {
    const { items } = sort([
      ['Canal S1 E1', `${HOST}/live/u/p/1.ts`],
      ['Filme (1999)', `${HOST}/movie/u/p/2.mp4`],
      ['Outro filme', `${HOST}/x/3.mkv?a=1`],
      ['Um Show S01E02 O começo', `${HOST}/series/u/p/4.mkv`],
      ['Um Show S01 E01', `${HOST}/series/u/p/5.mkv`],
      ['um show s02e01', `${HOST}/series/u/p/6.mkv`],
    ]);
    expect(items('channels')).toMatchObject([{ name: 'Canal S1 E1', number: 1 }]);
    expect(items('movies')).toMatchObject([
      { name: 'Filme (1999)', year: 1999, extension: 'mp4' },
      { name: 'Outro filme', year: null },
    ]);
    const [show, ...others] = items('series') as { id: string; name: string }[];
    expect(others).toEqual([]);
    expect(show?.name).toBe('Um Show');
    expect(items('episodes')).toMatchObject([
      { series: show?.id, season: 1, episode: 2, name: 'O começo' },
      { series: show?.id, season: 1, episode: 1, name: '' },
      { series: show?.id, season: 2, episode: 1 },
    ]);
  });

  it('keeps the identifier after a new password, and never repeats one', () => {
    expect(entryId(`${HOST}/live/ana/old/7.ts`)).toBe(entryId(`${HOST}/live/ana/new/7.ts`));
    expect(entryId(`${HOST}/a/o%20ld/7`, ['a', 'o ld'])).toBe(
      entryId(`${HOST}/a/new/7`, ['a', 'new']),
    );
    expect(entryId(`${HOST}/hls/one/7`)).not.toBe(entryId(`${HOST}/hls/two/7`));
    expect(entryId(`${HOST}/7?token=old&x=1`)).toBe(entryId(`${HOST}/7?token=new&x=1`));
    expect(entryId(`${HOST}/live/a/b/7.ts`)).not.toBe(entryId(`${HOST}/live/a/b/8.ts`));
    expect(entryId(`${HOST}/live/ana/old/x.ts`)).toBe(entryId(`${HOST}/live/ana/new/x.ts`));
    expect(entryId('http://a:old@tv.example.com/7')).toBe(entryId('http://a:new@tv.example.com/7'));
    expect(entryId(`${HOST}/7?mac=old`)).toBe(entryId(`${HOST}/7?mac=new`));
    expect(entryId(`${HOST}/a/b/c`)).not.toBe(entryId(`${HOST}/a/d/c`));
    const { items } = sort([
      ['Um', `${HOST}/1`],
      ['Um de novo', `${HOST}/1`],
      ['E de novo', `${HOST}/1`],
    ]);
    const ids = (items('channels') as { id: string }[]).map(({ id }) => id);
    expect(new Set(ids).size).toBe(3);
  });
});
