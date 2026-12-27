import { describe, expect, it } from 'vitest';
import { CatalogBuilder, decode, KINDS, slice, type Items, type Kind } from './catalog';
import { GuideBuilder, guideChannel, nowAndNext, programmesIn } from './guide';
import { JsonObjects } from './jsonObjects';
import { m3uSorter, M3uReader, type M3uEntry } from './m3u';
import { maskSecrets } from './secrets';
import { plainText, XmltvReader } from './xmltv';
import * as xtream from './xtream';

const HOST = 'http://tv.example.com';

/** Feeds a reader in pieces of a fixed size. */
function feed(reader: { push: (text: string) => void }, text: string, size = text.length || 1) {
  for (let from = 0; from < text.length; from += size) reader.push(text.slice(from, from + size));
}

function readList(text: string, size?: number) {
  const entries: M3uEntry[] = [];
  const reader = new M3uReader((entry) => entries.push(entry));
  feed(reader, text, size);
  reader.end();
  return { entries, ignored: reader.ignored, guide: reader.guide };
}

const names = (text: string) => readList(text).entries.map(({ name }) => name);

/** Sorts a list and gives back what a screen would read. */
function catalogOf(text: string, size?: number) {
  const builder = new CatalogBuilder();
  const reader = new M3uReader(m3uSorter(builder));
  const rows = new Map<number, string[]>();
  const keep = () => builder.take().forEach((block) => rows.set(block.number, block.rows));
  for (let from = 0; from < text.length; from += size ?? text.length) {
    reader.push(text.slice(from, from + (size ?? text.length)));
    keep();
  }
  reader.end();
  builder.finish().forEach((block) => rows.set(block.number, block.rows));
  const items = <K extends Kind>(kind: K, category: string | null = null): Items[K][] => {
    const all = builder.categories[kind].filter(({ id }) => category === null || id === category);
    return slice(all, 0, Infinity).flatMap(([block, start, count]) =>
      (rows.get(block) ?? []).slice(start, start + count).map((line) => decode[kind](line)),
    );
  };
  return { categories: builder.categories, items, ignored: reader.ignored };
}

/** Time that a piece of work takes, in milliseconds. */
function timed(work: () => void): number {
  const start = performance.now();
  work();
  return performance.now() - start;
}

describe('M3U: odd lists', () => {
  it('reads quotes, commas and signs inside the attributes and the title', () => {
    const { entries, ignored } = readList(
      [
        '#EXTM3U',
        '#EXTINF:-1 tvg-name="O "Grande" Dia" group-title="A, B",O "Grande" Dia, parte 1',
        `${HOST}/1`,
        "#EXTINF:-1 tvg-id='x' group-title=\"D'Ouro\",E = mc2",
        `${HOST}/2`,
        '#EXTINF:-1 tvg-id="" tvg-logo="" group-title="",|BR| ★ Canal 🇧🇷',
        `${HOST}/3?a=1,2&b="x"`,
        '#EXTINF:-1 TVG-ID="Um" Group-Title="G", Maiúsculas ',
        `  ${HOST.toUpperCase()}/4  `,
      ].join('\n'),
    );
    expect(ignored).toBe(0);
    expect(entries).toMatchObject([
      { name: 'O "Grande" Dia, parte 1', group: 'A, B' },
      { name: 'E = mc2', group: "D'Ouro" },
      { name: '|BR| ★ Canal 🇧🇷', group: '', guide: '', logo: '' },
      { name: 'Maiúsculas', group: 'G', guide: 'Um' },
    ]);
  });

  it.each([1, 2, 3, 5, 17])('takes "\\r\\n" and "\\n" mixed, in pieces of %i', (size) => {
    const text = `\uFEFF#EXTM3U\r\n\r\n#EXTINF:-1,Um\r\n${HOST}/1\n#EXTINF:-1,Dois 😀\r\r\n${HOST}/2`;
    expect(readList(text, size)).toEqual(readList(text));
    expect(readList(text, size).entries.map(({ name }) => name)).toEqual(['Um', 'Dois 😀']);
  });

  it('counts every malformed entry of a list and keeps all the good ones', () => {
    const bad = [
      '#EXTINF:-1,Sem endereço',
      `${HOST}/sem-extinf`,
      `#EXTINF:-1\n${HOST}/sem-nome`,
      '#EXTINF:-1,Vazio\nhttp://',
      '#EXTINF:-1,Local\nfile:///etc/hosts',
      `#EXTINF:-1,Longo\n${HOST}/${'x'.repeat(5000)}`,
    ];
    const lines = ['#EXTM3U'];
    for (let i = 0; i < 600; i += 1) {
      lines.push(`#EXTINF:-1,Bom ${i}`, `${HOST}/${i}`, bad[i % bad.length] ?? '');
    }
    const { entries, ignored } = readList(lines.join('\n'));
    expect(entries).toHaveLength(600);
    expect(ignored).toBe(600);
  });

  // Merged lists carry leftovers of HLS files. One line must not lose the rest (M3U-2).
  it('goes on after a stray HLS tag in the middle of a list', () => {
    const text = [
      '#EXTM3U',
      '#EXTINF:-1,Um',
      `${HOST}/1`,
      '#EXT-X-STREAM-INF:BANDWIDTH=1280000',
      '#EXTINF:-1,Dois',
      `${HOST}/2`,
    ].join('\n');
    expect(names(text)).toEqual(['Um', 'Dois']);
  });

  it('keeps the guide of the first header when lists were joined', () => {
    const { guide, entries } = readList(
      [
        `#EXTM3U url-tvg="${HOST}/guide.xml"`,
        '#EXTINF:-1,Um',
        `${HOST}/1`,
        '\uFEFF#EXTM3U',
        '#EXTINF:-1,Dois',
        `${HOST}/2`,
      ].join('\n'),
    );
    expect(entries).toHaveLength(2);
    expect(guide).toBe(`${HOST}/guide.xml`);
  });

  // The reader says that it takes the old "\r" line break: also in a real size.
  it('reads a list of 200 KB that only has "\\r" line breaks', () => {
    const lines = Array.from({ length: 4000 }, (_, i) => `#EXTINF:-1,Canal ${i}\r${HOST}/${i}`);
    expect(names(`#EXTM3U\r${lines.join('\r')}`)).toHaveLength(4000);
    expect(readList(`#EXTM3U\r${lines.join('\r')}`, 16_384).entries).toHaveLength(4000);
  });

  it('keeps groups with names of the language apart from the others', () => {
    const groups = ['__proto__', 'constructor', 'A B', '', 'toString', 'a b'];
    const text = groups
      .map((group, i) => `#EXTINF:-1 group-title="${group}",hasOwnProperty\n${HOST}/${i}`)
      .join('\n');
    const { categories, items } = catalogOf(text);
    expect(categories.channels.map(({ id }) => id)).toEqual(groups);
    for (const group of groups) expect(items('channels', group)).toHaveLength(1);
    expect(items('channels')).toHaveLength(groups.length);
  });

  // Tabs and line breaks separate what is stored: none may come from the list.
  it('keeps the rows whole when names and groups carry control characters', () => {
    const line = (group: string, i: number) =>
      `#EXTINF:-1 group-title="${group}" tvg-id="a\tb",Um\tDois\u2028Três\u0000\n${HOST}/${i}\t2`;
    const { categories, items } = catalogOf([line('A\tB', 1), line('A B', 2)].join('\n'));
    // Two groups that look the same on the screen are one.
    expect(categories.channels.map(({ name, count }) => [name, count])).toEqual([['A B', 2]]);
    expect(items('channels')).toMatchObject([
      { name: 'Um Dois Três', guide: 'a b', number: 1 },
      { name: 'Um Dois Três', guide: 'a b', number: 2 },
    ]);
  });
});

describe('M3U: episodes', () => {
  const kindsOf = (name: string) => {
    const { items } = catalogOf(`#EXTINF:-1 group-title="G",${name}\n${HOST}/series/x/y/1.mkv`);
    return { movies: items('movies'), series: items('series'), episodes: items('episodes') };
  };

  it.each([
    ['Show S00E00', 0, 0],
    ['Show S1E1', 1, 1],
    ['Show.S01.E1000', 1, 1000],
    ['Show - s01 - e02 - Título', 1, 2],
    ['Show (2020) S100E05', 100, 5],
    ['S.W.A.T. S01E02', 1, 2],
    ['Show S01E01-E02', 1, 1],
  ])('reads %j', (name, season, episode) => {
    expect(kindsOf(name).episodes).toMatchObject([{ season, episode }]);
  });

  // The architecture promises that `S01E02` in the name makes an episode.
  it.each([
    ['two episodes in one file', 'Show S01E01E02', 1, 1],
    ['a season named after its year', 'Show S2024E05', 2024, 5],
  ])('does not take for a film %s', (_, name, season, episode) => {
    expect(kindsOf(name)).toMatchObject({ movies: [], episodes: [{ season, episode }] });
  });

  it('keeps the order and the repeated numbers of a series', () => {
    const numbers = ['S02E01', 'S01E10', 'S01E2', 'S01E02', 'S00E01'];
    const text = numbers
      .map((code, i) => `#EXTINF:-1 group-title="G",Show ${code}\n${HOST}/s/${i}.mkv`)
      .join('\n');
    const { items } = catalogOf(text);
    expect(items('series')).toHaveLength(1);
    expect(items('episodes').map(({ season, episode }) => [season, episode])).toEqual([
      [2, 1],
      [1, 10],
      [1, 2],
      [1, 2],
      [0, 1],
    ]);
  });
});

describe('M3U: identifiers', () => {
  const idsByName = (entries: [name: string, path: string][]) => {
    const text = entries.map(([name, path]) => `#EXTINF:-1,${name}\n${HOST}${path}`).join('\n');
    return Object.fromEntries(
      catalogOf(text)
        .items('channels')
        .map(({ id, name }) => [name, id]),
    );
  };

  // Favorites are kept by identifier: if it follows the order, they move to another channel.
  it('does not swap two channels when the provider changes the order', () => {
    // Folders that look like an account, but tell one channel from the other.
    const one: [string, string] = ['Um', '/hls/canal-um/1'];
    const two: [string, string] = ['Dois', '/hls/canal-dois/1'];
    expect(idsByName([two, one])).toEqual(idsByName([one, two]));
  });

  it('never repeats an identifier', () => {
    const text = Array.from(
      { length: 3000 },
      (_, i) => `#EXTINF:-1,Canal ${i}\n${HOST}/live/a/b/${i % 1000}.ts`,
    ).join('\n');
    const ids = catalogOf(text)
      .items('channels')
      .map(({ id }) => id);
    expect(new Set(ids).size).toBe(3000);
  });
});

describe('size', () => {
  it('sorts 100 thousand entries in 5 thousand groups, in small pieces', () => {
    const text = Array.from(
      { length: 100_000 },
      (_, i) =>
        `#EXTINF:-1 tvg-id="c${i}" group-title="Grupo ${i % 5000}",Canal ${i}\n${HOST}/${i}`,
    ).join('\n');
    let found: ReturnType<typeof catalogOf> | null = null;
    const spent = timed(() => {
      found = catalogOf(text, 256);
    });
    const { categories, items } = found as unknown as ReturnType<typeof catalogOf>;
    expect(categories.channels).toHaveLength(5000);
    expect(new Set(items('channels').map(({ id }) => id)).size).toBe(100_000);
    expect(items('channels', 'Grupo 4999')).toHaveLength(20);
    expect(spent).toBeLessThan(5000);
  });

  // Providers point what is off the air to one same address.
  it('does not slow down with one address repeated 20 thousand times', () => {
    const list = (count: number, address: (i: number) => string) =>
      Array.from({ length: count }, (_, i) => `#EXTINF:-1,Canal ${i}\n${address(i)}`).join('\n');
    const different = list(20_000, (i) => `${HOST}/${i}`);
    const repeated = list(20_000, () => `${HOST}/off`);
    const usual = timed(() => catalogOf(different));
    expect(timed(() => catalogOf(repeated))).toBeLessThan(usual * 5 + 500);
  });

  // One bad line must not hold the worker: the list has a limit of 1 MB for each.
  it.each([
    ['an attribute without quotes', `#EXTINF:-1 ${'a'.repeat(200_000)}`],
    ['a word before a quote', `#EXTINF:-1 ${'a'.repeat(200_000)} ="x",Um`],
    ['a film name', `#EXTINF:-1,${'-'.repeat(200_000)}x`],
  ])('does not hang with %s of 200 KB', (_, line) => {
    expect(timed(() => catalogOf(`#EXTM3U\n${line}\n${HOST}/1.mkv`))).toBeLessThan(1000);
  });

  it('does not hang with a guide text full of open signs', () => {
    expect(timed(() => plainText('<'.repeat(100_000)))).toBeLessThan(1000);
  });

  it('reads 100 thousand items of a panel, in small pieces', () => {
    const item = (i: number) => JSON.stringify({ stream_id: i, name: `Canal "${i}" {[`, x: [{}] });
    const text = `[${Array.from({ length: 100_000 }, (_, i) => item(i)).join(',')}]`;
    let count = 0;
    const reader = new JsonObjects(() => {
      count += 1;
    });
    const spent = timed(() => feed(reader, text, 100));
    expect(reader.end()).toBe(true);
    expect(count).toBe(100_000);
    expect(spent).toBeLessThan(4000);
  });
});

describe('Xtream: swapped types', () => {
  const odd: unknown[] = [null, true, [], {}, { a: 1 }, [null], Number.NaN, '', '  ', -1, Infinity];

  it('reads any type in any field without throwing', () => {
    const fields = [
      ...['stream_id', 'series_id', 'name', 'category_id', 'category_ids', 'category_name', 'num'],
      ...['stream_icon', 'cover', 'rating', 'year', 'releaseDate', 'container_extension'],
      ...['epg_channel_id', 'info', 'episodes', 'epg_listings', 'user_info', 'server_info'],
    ];
    for (const value of odd) {
      const raw = Object.fromEntries(fields.map((field) => [field, value]));
      xtream.readCategory(raw);
      expect(typeof xtream.categoryOf(raw)).toBe('string');
      for (const field of fields) {
        const base = { stream_id: 1, series_id: 1, name: 'Um', [field]: value };
        for (const item of [
          xtream.readChannel(base),
          xtream.readMovie(base),
          xtream.readSeries(base),
        ]) {
          if (item) expect([typeof item.id, typeof item.name]).toEqual(['string', 'string']);
        }
      }
      expect(xtream.readMovieDetails(raw).minutes).toBeNull();
      expect(xtream.readSeriesDetails(raw).episodes).toEqual([]);
      expect(xtream.readShortGuide(raw)).toEqual([]);
      xtream.readAccount(raw, 0);
    }
  });

  it('keeps the same category number of two sections apart', () => {
    const builder = new CatalogBuilder();
    for (const kind of ['channels', 'movies'] as const) {
      builder.category(kind, '1', kind);
      builder.category(kind, '1', 'repeated');
    }
    const channel = xtream.readChannel({ stream_id: 1, name: 'Um', category_id: 1 });
    const movie = xtream.readMovie({ stream_id: '1', name: 'Dois', category_id: '1' });
    if (!channel || !movie) throw new Error('not read');
    builder.add('channels', xtream.categoryOf({ category_id: 1 }), channel);
    builder.add('movies', xtream.categoryOf({ category_id: '1' }), movie);
    builder.finish();
    expect(KINDS.map((kind) => builder.categories[kind].map(({ name }) => name))).toEqual([
      ['channels'],
      ['movies'],
      [],
      [],
    ]);
  });

  // The object names the season even when the episode itself does not.
  it('takes the season from the key when the episode has none', () => {
    const episodes = { 1: [{ id: 1, episode_num: 1 }], 2: [{ id: 2, episode_num: '1' }] };
    const read = xtream.readSeriesDetails({ episodes }).episodes;
    expect(read.map(({ id, season }) => [id, season])).toEqual([
      ['1', 1],
      ['2', 2],
    ]);
  });

  // With HTTP 200, a refusal would pass for "this panel has no channels".
  it.each(['forbidden', 'too many connections', '"Too many connections"', '{"error":"busy"}'])(
    'does not take the refusal %j for an empty list',
    (text) => {
      const outcome = () => {
        const reader = new JsonObjects(() => undefined);
        feed(reader, text);
        if (!reader.end()) throw new Error('cut');
      };
      expect(outcome).toThrow();
    },
  );
});

describe('XMLTV', () => {
  const NOW = Date.UTC(2026, 11, 27, 15);
  const at = (hour: number, minute = 0) =>
    `202612${27 + Math.floor(hour / 24)}${String(hour % 24).padStart(2, '0')}${String(minute).padStart(2, '0')}00 +0000`;
  const programme = (id: string, start: number, stop: number, title = `${start}`) =>
    `<programme start="${at(start)}" stop="${at(stop)}" channel="${id}"><title>${title}</title></programme>`;

  function guideOf(xml: string, channels: { guide: string; name: string }[], size?: number) {
    const builder = new GuideBuilder(channels, NOW);
    const reader = new XmltvReader({
      onChannel: (id, found) => builder.channel(id, found),
      follows: (id) => builder.follows(id),
      covers: (start, stop) => builder.covers(start, stop),
      onProgramme: (id, found) => builder.add(id, found),
    });
    feed(reader, xml, size);
    const rows = builder.finish().flatMap((block) => block.rows);
    const index = builder.index();
    const of = (channel: { guide: string; name: string }) => {
      const id = guideChannel(index, channel);
      return id === null ? [] : programmesIn(rows, id);
    };
    return { of, ignored: reader.ignored, valid: reader.valid };
  }

  it.each([1, 9, 10_000])('needs no <channel> and no order, in pieces of %i', (size) => {
    const um = { guide: 'um', name: 'Um' };
    const dois = { guide: 'dois', name: 'Dois' };
    const xml = `<tv>${programme('dois', 17, 18)}${programme('um', 16, 17)}${programme('dois', 15, 17)}
      ${programme('um', 14, 16)}<channel id="um"><display-name>Um</display-name></channel></tv>`;
    const { of } = guideOf(xml, [um, dois], size);
    expect(of(um).map(({ title }) => title)).toEqual(['14', '16']);
    expect(of(dois).map(({ title }) => title)).toEqual(['15', '17']);
  });

  it('skips times that make no sense and goes on', () => {
    const channel = { guide: 'um', name: 'Um' };
    const broken = [
      ['', ''],
      ['2026', '2027'],
      [at(16), at(16)],
      [at(17), at(16)],
      ['agora', at(16)],
    ].map(([start, stop]) =>
      programme('um', 0, 0).replace(
        /start="[^"]*" stop="[^"]*"/,
        `start="${start}" stop="${stop}"`,
      ),
    );
    const { of, ignored } = guideOf(`<tv>${broken.join('')}${programme('um', 15, 16)}</tv>`, [
      channel,
    ]);
    expect(of(channel)).toHaveLength(1);
    expect(ignored).toBe(broken.length);
  });

  it('finds what is on among programmes that overlap or repeat', () => {
    const channel = { guide: 'um', name: 'Um' };
    const xml = [
      programme('um', 13, 14),
      programme('um', 14, 16, 'A'),
      programme('um', 14, 16, 'A'),
      programme('um', 15, 17, 'B'),
      programme('um', 17, 18, 'C'),
    ].join('');
    const { current, next } = nowAndNext(guideOf(`<tv>${xml}</tv>`, [channel]).of(channel), NOW);
    expect(current?.title).toBe('A');
    expect(next?.title).toBe('C');
  });

  it('works with channels called __proto__', () => {
    const channel = { guide: '__proto__', name: 'constructor' };
    const { of } = guideOf(`<tv>${programme('__proto__', 15, 16)}</tv>`, [channel]);
    expect(of(channel)).toHaveLength(1);
    expect(of({ guide: 'toString', name: 'valueOf' })).toEqual([]);
  });

  // The panel and its guide write the same identifier, and only one of them is tidied up.
  it('matches an identifier with two spaces, from a panel', () => {
    const raw = { stream_id: 1, name: 'Outro', epg_channel_id: 'canal  um' };
    const channel = xtream.readChannel(raw);
    if (!channel) throw new Error('not read');
    const { of } = guideOf(`<tv>${programme('canal  um', 15, 16)}</tv>`, [channel]);
    expect(of(channel)).toHaveLength(1);
  });

  it('uses the channel that has programmes when two share the name', () => {
    const channel = { guide: '', name: 'Canal Um' };
    const xml = `<tv><channel id="um.hd"><display-name>Canal Um HD</display-name></channel>
      <channel id="um.sd"><display-name>Canal Um</display-name></channel>${programme('um.sd', 15, 16)}</tv>`;
    expect(guideOf(xml, [channel]).of(channel)).toHaveLength(1);
  });

  it('leaves entities that it does not know as they came', () => {
    expect(plainText('&nada; &constructor; &toString;')).toBe('&nada; &constructor; &toString;');
  });
});

describe('secrets', () => {
  // A quote ends the address for the pattern, but not for the player (PER-9).
  it.each(["'", '"', '<', ' '])('hides the whole password when it has %j', (sign) => {
    const word = ['abc', 'wxyz'].join(sign);
    const address = [HOST, 'live', 'someone', word, '7.ts'].join('/');
    expect(maskSecrets(`Falhou: ${address}`, ['someone', word])).not.toContain('wxyz');
  });
});
