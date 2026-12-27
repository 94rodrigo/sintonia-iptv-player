import { describe, expect, it } from 'vitest';
import { GuideBuilder, guideChannel, nameKey, nowAndNext, programmesIn } from './guide';
import { parseTime, plainText, XmltvReader } from './xmltv';

const NOW = Date.UTC(2026, 11, 27, 15);
const HOUR = 3_600_000;

it.each([
  ['20261227120000 -0300', NOW],
  ['20261227150000 +0000', NOW],
  ['20261227150000', NOW],
  ['202612271630 +01:30', NOW],
  ['amanhã', null],
])('reads the time %j', (text, expected) => {
  expect(parseTime(text)).toBe(expected);
});

it('solves entities and CDATA', () => {
  expect(plainText('A &amp; B &#233;&#xE9; &lt;x&gt; <![CDATA[<C> & D]]> &other;\n')).toBe(
    'A & B éé <x> <C> & D &other;',
  );
  expect(plainText('&#0;&#x110000;a')).toBe('a');
  expect(plainText('&constructor;&toString;')).toBe('&constructor;&toString;');
});

it.each([
  ['Canal Um FHD', 'canal um'],
  ['Notícias [HD]', 'noticias'],
  ['Canal+ H.265', 'CANAL+'],
])('%j and %j are the same channel', (a, b) => {
  expect(nameKey(a)).toBe(nameKey(b));
});

it('keeps the names that are only a quality, or in other alphabets', () => {
  expect(nameKey('4K')).toBe('4k');
  expect(nameKey('Канал 1')).toBe('канал1');
});

const XML = `<?xml version="1.0"?><tv>
<channel id="UM.br"><display-name lang="pt">Canal Um</display-name></channel>
<channel id="dois"><display-name>Outro</display-name><display-name>Canal Dois</display-name></channel>
<channel id='vazio'/>
<programme start="20261227160000 +0000" stop="20261227170000 +0000" channel="UM.br"><title>Depois</title></programme>
<programme start="20261227143000 +0000" stop="20261227160000 +0000" channel="UM.br"><title lang="pt">Agora &amp; já</title><desc>${'x'.repeat(500)}</desc></programme>
<programme stop="20261227160000 +0000" start="20261227150000 +0000" channel="dois"><title>Pelo nome</title></programme>
<programme start="20261227150000 +0000" stop="20261227160000 +0000" channel="desconhecido"><title>Fora</title></programme>
<programme start="20261220150000 +0000" stop="20261220160000 +0000" channel="UM.br"><title>Antigo</title></programme>
<programme start="x" stop="y" channel="UM.br"><title>Quebrado</title></programme>
<programme start="20261227150000 +0000" stop="20261227160000 +0000" channel="UM.br"><title></title></programme>
<programme start="1" stop="2" channel="UM.br"/>
</tv>`;

describe('guide', () => {
  const channels = [
    { guide: 'um.BR', name: 'Um' },
    { guide: '', name: 'Canal Dois HD' },
    { guide: 'errado', name: 'Canal Um' },
    { guide: '', name: 'Sem guia' },
  ];
  it.each([1, 13, 100_000])('keeps only what the list needs, in pieces of %i', (size) => {
    const builder = new GuideBuilder(channels, NOW);
    const reader = new XmltvReader({
      onChannel: (id, names) => builder.channel(id, names),
      follows: (id) => builder.follows(id),
      covers: (start, stop) => builder.covers(start, stop),
      onProgramme: (id, programme) => builder.add(id, programme),
    });
    for (let from = 0; from < XML.length; from += size) reader.push(XML.slice(from, from + size));
    const rows = builder.finish().flatMap((block) => block.rows);
    const index = builder.index();
    expect(reader.valid).toBe(true);
    expect(reader.ignored).toBe(2);
    expect(builder.programmes).toBe(3);
    expect(channels.map((channel) => guideChannel(index, channel))).toEqual([
      'um.br',
      'dois',
      'um.br',
      null,
    ]);
    const programmes = programmesIn(rows, 'um.br');
    expect(programmes.map(({ title }) => title)).toEqual(['Agora & já', 'Depois']);
    expect(programmes[0]?.description).toHaveLength(300);
    expect(nowAndNext(programmes, NOW)).toEqual({ current: programmes[0], next: programmes[1] });
    expect(nowAndNext(programmes, NOW + 9 * HOUR)).toEqual({ current: null, next: null });
  });

  it.each(['<', '<![CDATA[', '<display-name>', '<display-name', '&', " id='"])(
    'reads thousands of %j in little time',
    (piece) => {
      const reader = new XmltvReader({
        onChannel: () => undefined,
        follows: () => true,
        covers: () => true,
        onProgramme: () => undefined,
      });
      const body = piece.repeat(250_000 / piece.length);
      const started = performance.now();
      reader.push(`<tv><channel id="a">${body}</channel><channel${body}>x</channel>`);
      expect(performance.now() - started).toBeLessThan(500);
    },
  );

  it('does not grow with a file that never closes an element', () => {
    const reader = new XmltvReader({
      onChannel: () => undefined,
      follows: () => true,
      covers: () => true,
      onProgramme: () => undefined,
    });
    reader.push('<html>');
    expect(reader.valid).toBe(false);
    for (let i = 0; i < 20; i += 1) reader.push(`<programme>${'x'.repeat(50_000)}`);
    expect(reader.ignored).toBeGreaterThan(0);
  });
});

it('takes the start of the next programme when the end is missing', () => {
  const now = Date.UTC(2026, 11, 27, 15);
  const builder = new GuideBuilder([{ guide: 'um', name: 'Um' }], now);
  const reader = new XmltvReader({
    onChannel: () => undefined,
    follows: (id) => builder.follows(id),
    covers: (start, stop) => builder.covers(start, stop),
    onProgramme: (id, programme) => builder.add(id, programme),
  });
  const programme = (hour: number) =>
    `<programme start="20261227${hour}0000 +0000" channel="um"><title>${hour}</title></programme>`;
  reader.push(`<tv>${programme(14)}${programme(17)}</tv>`);
  const rows = builder.finish().flatMap((block) => block.rows);
  const found = programmesIn(rows, 'um').map(({ start, stop }) => (stop - start) / 3_600_000);
  expect(found).toEqual([3, 1]);
});
