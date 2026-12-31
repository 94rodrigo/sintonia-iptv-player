import { strToU8, zipSync } from 'fflate';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isOfEpisode, readFile } from './file';
import { hashFile } from './fileHash';
import { linesAt, readCues, type Cue } from './srt';
import { cleanTitle } from './title';

afterEach(() => vi.unstubAllGlobals());

const clock = (seconds: number) =>
  new Date(seconds * 1000).toISOString().slice(11, 23).replace('.', ',');
const block = (number: number, from: number, to: number, text: string) =>
  `${number}\n${clock(from)} --> ${clock(to)}\n${text}\n`;
const linesOf = (file: string) => readCues(file).map(({ lines }) => lines);

describe('cleanTitle, with names of real films and lists', () => {
  it.each([
    ['Vingadores: Ultimato (2019) DUAL ÁUDIO', null, 'Vingadores: Ultimato', 2019],
    ['Mulher-Maravilha 1984 (2020)', null, 'Mulher-Maravilha 1984', 2020],
    ['Mulher-Maravilha 1984', 2020, 'Mulher-Maravilha 1984', 2020],
    ['2001: Uma Odisseia no Espaço', 1968, '2001: Uma Odisseia no Espaço', 1968],
    ['Homem-Aranha: Sem Volta para Casa HDCAM', 2021, 'Homem-Aranha: Sem Volta para Casa', 2021],
    ['BR: Tropa de Elite 2 - 1080p', null, 'Tropa de Elite 2', null],
    ['4K | Oppenheimer (2023)', null, 'Oppenheimer', 2023],
    ['[4K] Oppenheimer 2023', 2023, 'Oppenheimer', 2023],
    ['Dark (Legendado) S01E02', null, 'Dark', null],
    ['Breaking Bad T5 E14', null, 'Breaking Bad', null],
    ['Round 6 [L]', 2021, 'Round 6', 2021],
    ['T2: Trainspotting', 2017, 'T2: Trainspotting', 2017],
    ['1984', 1956, '1984', 1956],
    ['[REC]', 2007, '[REC]', 2007],
  ])('cleans %s', (name, year, title, known) => {
    expect(cleanTitle(name, year)).toEqual({ title, year: known });
  });

  // "The Last Picture Show" and a Brazilian film of 2010.
  it.each([
    ['A Última Sessão de Cinema', 1971],
    ['Segurança Nacional', 2010],
  ])('keeps the last word of %s, which is part of the name', (name, year) => {
    expect(cleanTitle(name, year).title).toBe(name);
  });

  // "encanto" is another film, and "2" is no name at all.
  it.each([
    ['(Des)encanto', 2018],
    ['[REC] 2', 2009],
  ])('keeps the brackets of %s, which are part of the name', (name, year) => {
    expect(cleanTitle(name, year).title).toBe(name);
  });

  it.each([
    ['Duna Dublado 2021', 2021],
    ['Duna Dublado - 2021', null],
    ['Duna 4K - 2021', null],
  ])('takes out what comes before the year in %s', (name, year) => {
    expect(cleanTitle(name, year)).toEqual({ title: 'Duna', year: 2021 });
  });
});

describe('readCues, with files that have defects', () => {
  it('reads thousands of lines, in order', () => {
    const file = Array.from({ length: 15_000 }, (_, index) =>
      block(index + 1, index * 2, index * 2 + 1, `Fala ${index}`),
    );
    const cues = readCues(file.reverse().join('\n'));
    expect(cues).toHaveLength(15_000);
    expect(linesAt(cues, 20_000.5)).toEqual(['Fala 10000']);
    expect(linesAt(cues, 20_001.5)).toEqual([]);
  });

  it('keeps both of two cues with the same times', () => {
    const cues = readCues(`${block(1, 1, 2, 'A')}\n${block(2, 1, 2, 'B')}`);
    expect(linesAt(cues, 1.5)).toEqual(['A', 'B']);
  });

  it('survives a file cut in the middle', () => {
    expect(linesOf(`${block(1, 1, 2, 'A')}\n2\n00:00:03,0`)[0]?.[0]).toBe('A');
  });

  it('does not show the numbers of a file with doubled line endings', () => {
    const file = `${block(1, 1, 2, 'A')}\n${block(2, 3, 4, 'B')}`;
    // Left by programs that convert the endings of Windows twice.
    expect(linesOf(file.replace(/\n/g, '\r\r\n'))).toEqual([['A'], ['B']]);
  });

  it.each([
    '00:00:03 --> 00:00:04',
    '00:00:03:000 --> 00:00:04:000',
    '00:00:03,0000 --> 00:00:04,0000',
    '-00:00:03,000 --> 00:00:04,000',
  ])('never shows the broken time %s as something that was said', (times) => {
    const file = `${block(1, 1, 2, 'A')}\n2\n${times}\nB\n`;
    expect(linesOf(file).flat().join(' ')).not.toContain('-->');
  });

  it.each([
    ['tags', '<a'],
    ['codes', '{\\'],
  ])('does not hold the app with a long line of open %s', (_, piece) => {
    // Under 80 KB, when files of up to 2 MB are accepted.
    const file = block(1, 1, 2, piece.repeat(40_000));
    const start = performance.now();
    readCues(file);
    expect(performance.now() - start).toBeLessThan(250);
  });
});

describe('linesAt', () => {
  it('keeps a sign on the screen while many lines are said over it', () => {
    const sign: Cue = { start: 0, end: 120, lines: ['PLACA'] };
    const talk = Array.from({ length: 20 }, (_, index): Cue => ({
      start: 1 + index * 3,
      end: 3 + index * 3,
      lines: [`${index}`],
    }));
    expect(linesAt([sign, ...talk], 20)).toContain('PLACA');
    expect(linesAt([sign, ...talk], 50)).toContain('PLACA');
  });
});

describe('readFile', () => {
  const season = zipSync({
    'Serie.S01E01.srt': strToU8('um'),
    'Serie.S01E11.srt': strToU8('onze'),
    'Serie.S11E01.srt': strToU8('outra'),
    '__MACOSX/._Serie.S01E01.srt': strToU8('x'.repeat(50)),
  });

  it('takes the right episode out of a season', () => {
    expect(readFile(season, { season: 1, episode: 1 })).toBe('um');
    expect(readFile(season, { season: 1, episode: 11 })).toBe('onze');
    expect(() => readFile(season, { season: 2, episode: 1 })).toThrow('format');
  });

  it('refuses a package cut in the middle', () => {
    expect(() => readFile(season.slice(0, 60), null)).toThrow('format');
  });

  it('is not fooled by the size of the picture', () => {
    const name = 'Serie.1x02.1920x1080.H.264.srt';
    expect(isOfEpisode(name, { season: 1, episode: 2 })).toBe(true);
    expect(isOfEpisode(name, { season: 20, episode: 1080 })).toBe(false);
  });
});

describe('hashFile', () => {
  it('opens no connection when the user already left', async () => {
    // One that was already cancelled never gets to the network.
    let connections = 0;
    vi.stubGlobal('fetch', (_: string, { signal }: { signal: AbortSignal }) => {
      if (!signal.aborted) connections += 1;
      return Promise.reject(new TypeError());
    });
    const controller = new AbortController();
    controller.abort();
    expect(await hashFile('http://a.test/film', controller.signal)).toBeNull();
    expect(connections).toBe(0);
  });
});
