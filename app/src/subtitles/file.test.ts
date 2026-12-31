import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { decodeText, isOfEpisode, readFile } from './file';

const TEXT = 'Ação, coração, você, à';
const latin = (text: string) => Uint8Array.from(text, (letter) => letter.charCodeAt(0));

describe('decodeText', () => {
  it('keeps the accents in every encoding', () => {
    expect(decodeText(strToU8(TEXT))).toBe(TEXT);
    expect(decodeText(strToU8(`\ufeff${TEXT}`))).toBe(TEXT);
    expect(decodeText(latin(TEXT))).toBe(TEXT);
    const wide = [0xff, 0xfe, ...[...TEXT].flatMap((letter) => [letter.charCodeAt(0), 0])];
    expect(decodeText(Uint8Array.from(wide))).toBe(TEXT);
    const swapped = [0xfe, 0xff, ...[...TEXT].flatMap((letter) => [0, letter.charCodeAt(0)])];
    expect(decodeText(Uint8Array.from(swapped))).toBe(TEXT);
  });

  it('reads the marks that only Windows has', () => {
    expect(decodeText(Uint8Array.from([0x93, 0x61, 0x94, 0x85]))).toBe('“a”…');
  });
});

describe('isOfEpisode', () => {
  it.each([
    ['Show.S01E02.srt', true],
    ['show 1x02.srt', true],
    ['Show.s1.e2.srt', true],
    ['Show.S01E20.srt', false],
    ['Show.S11E02.srt', false],
    ['Show.1080p.srt', false],
  ])('%s', (name, expected) => {
    expect(isOfEpisode(name, { season: 1, episode: 2 })).toBe(expected);
  });
});

describe('readFile', () => {
  it('reads a file that is not packed', () => {
    expect(readFile(latin(TEXT), null)).toBe(TEXT);
  });

  it('takes the largest subtitle of the package of a film', () => {
    const zip = zipSync({
      'readme.txt': strToU8('x'.repeat(500)),
      '__MACOSX/._film.srt': strToU8('x'.repeat(500)),
      'forced.srt': strToU8('a'),
      'film.srt': latin(TEXT),
    });
    expect(readFile(zip, null)).toBe(TEXT);
  });

  it('takes the episode out of a season', () => {
    const zip = zipSync({
      'a/Show.S01E01.srt': strToU8('one, and longer'),
      'a/Show.S01E02.srt': strToU8('two'),
    });
    expect(readFile(zip, { season: 1, episode: 2 })).toBe('two');
    expect(() => readFile(zip, { season: 1, episode: 3 })).toThrow('format');
  });

  it('takes the only file, whatever its name', () => {
    const zip = zipSync({ 'legenda.srt': strToU8('two') });
    expect(readFile(zip, { season: 1, episode: 2 })).toBe('two');
  });

  it('does not believe what the package says about the size', () => {
    const zip = zipSync({ 'a.srt': new Uint8Array(40 << 20) });
    // The size, in the header of the file and in the index at the end.
    const view = new DataView(zip.buffer);
    for (let at = 0; at + 30 < zip.length; at += 1) {
      const mark = view.getUint32(at, true);
      if (mark === 0x04034b50) view.setUint32(at + 22, 10, true);
      if (mark === 0x02014b50) view.setUint32(at + 24, 10, true);
    }
    const start = performance.now();
    expect(() => readFile(zip, null)).toThrow('format');
    expect(performance.now() - start).toBeLessThan(500);
  });

  it('opens the first of two files with the same name', () => {
    const [small, large] = ['one', 'x'.repeat(9)].map((text) =>
      zipSync({ 'a.srt': strToU8(text) }, { level: 0 }),
    );
    if (!small || !large) throw new Error();
    // Only the entries of both, with the index of the second.
    const body = small.slice(0, small.length - 22 - 46 - 5);
    const joined = new Uint8Array(body.length + large.length);
    joined.set(body);
    joined.set(large, body.length);
    const end = new DataView(joined.buffer, joined.length - 22);
    end.setUint32(16, end.getUint32(16, true) + body.length, true);
    expect(readFile(joined, null)).toBe('one');
  });

  it('refuses what is broken, empty or too large', () => {
    expect(() => readFile(strToU8('PK broken'), null)).toThrow('format');
    expect(() => readFile(zipSync({ 'a.txt': strToU8('a') }), null)).toThrow('format');
    expect(() => readFile(zipSync({ 'a.srt': new Uint8Array(3 << 20) }), null)).toThrow('format');
    expect(() => readFile(new Uint8Array(3 << 20), null)).toThrow('format');
  });
});
