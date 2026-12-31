import { describe, expect, it } from 'vitest';
import { linesAt, readCues } from './srt';

const FILE = `1
00:00:01,000 --> 00:00:03,500
Não é você, é a maçã.
<i>Coração</i>

2
00:01:02,250 --> 00:01:04,000 X1:100 X2:200
{\\an8}- Olá!
- Tchau &amp; até logo.
`;

describe('readCues', () => {
  it('reads the times and only the words', () => {
    expect(readCues(FILE)).toEqual([
      { start: 1, end: 3.5, lines: ['Não é você, é a maçã.', 'Coração'] },
      { start: 62.25, end: 64, lines: ['- Olá!', '- Tchau & até logo.'] },
    ]);
  });

  it('reads files with the line endings of Windows and of old Macs', () => {
    expect(readCues(FILE.replace(/\n/g, '\r\n'))).toEqual(readCues(FILE));
    expect(readCues(FILE.replace(/\n/g, '\r'))).toEqual(readCues(FILE));
  });

  it('reads WebVTT, with hours left out', () => {
    const file = 'WEBVTT\n\nintro\n00:05.500 --> 00:07.000 align:start\n<v Ana>Oi</v>\n';
    expect(readCues(file)).toEqual([{ start: 5.5, end: 7, lines: ['Oi'] }]);
  });

  it('reads cues without a blank line or a number between them', () => {
    const file = '00:00:01,000 --> 00:00:02,000\nA\n2\n00:00:03,000 --> 00:00:04,000\nB';
    expect(readCues(file).map(({ lines }) => lines)).toEqual([['A'], ['B']]);
  });

  it('keeps a number that somebody said', () => {
    const file = '1\n00:00:01,000 --> 00:00:02,000\n42\n\n2\n00:00:03,000 --> 00:00:04,000\nB';
    expect(readCues(file)[0]?.lines).toEqual(['42']);
  });

  it('skips empty and impossible cues, and puts the others in order', () => {
    const file = [
      '1\n00:00:09,000 --> 00:00:10,000\nlast',
      '2\n00:00:05,000 --> 00:00:04,000\nbackwards',
      '3\n00:00:06,000 --> 00:00:07,000\n<i></i>',
      '4\n00:00:01,000 --> 00:00:02,000\nfirst',
    ].join('\n\n');
    expect(readCues(file).map(({ lines }) => lines[0])).toEqual(['first', 'last']);
  });

  it('finds nothing in something else', () => {
    expect(readCues('<html>Not found</html>')).toEqual([]);
    expect(readCues('')).toEqual([]);
  });

  it('keeps signs that are not tags', () => {
    const file = '1\n00:00:01,000 --> 00:00:02,000\n2 < 3 & 5 > 4 &foo;';
    expect(readCues(file)[0]?.lines).toEqual(['2 < 3 & 5 > 4 &foo;']);
  });
});

describe('linesAt', () => {
  const cues = [
    { start: 1, end: 3, lines: ['a'] },
    { start: 2, end: 4, lines: ['b'] },
    { start: 10, end: 11, lines: ['c'] },
  ];

  it('shows a cue from its start until its end', () => {
    expect(linesAt(cues, 0.9)).toEqual([]);
    expect(linesAt(cues, 1)).toEqual(['a']);
    expect(linesAt(cues, 3.5)).toEqual(['b']);
    expect(linesAt(cues, 4)).toEqual([]);
    expect(linesAt(cues, 99)).toEqual([]);
  });

  it('shows two that overlap', () => {
    expect(linesAt(cues, 2.5)).toEqual(['a', 'b']);
  });

  it('gives the same object while nothing changes', () => {
    expect(linesAt(cues, 1.1)).toBe(linesAt(cues, 1.2));
    expect(linesAt(cues, 5)).toBe(linesAt([], 0));
  });
});
