import { expect, it } from 'vitest';
import { NameIndex, simplify, wordsOf } from './search';

function indexOf(...pieces: string[][]): NameIndex {
  const index = new NameIndex();
  pieces.forEach((names) => index.add(names));
  return index;
}

it('does not care for accents, capitals and letters in disguise', () => {
  expect(simplify('AÇÃO ᴴᴰ')).toBe('acao hd');
  expect(wordsOf('  O  Céu ')).toEqual(['o', 'ceu']);
  expect(wordsOf('a')).toEqual([]);
  expect(wordsOf(' ')).toEqual([]);
});

it('finds the place of each name in the whole list', () => {
  const index = indexOf(['Um', 'Dois', 'Três'], ['Quatro', 'Dois mil'], ['Dois']);
  expect(index.find(['dois'], 10)).toEqual({ total: 3, best: [1, 4, 5] });
  expect(index.find(['tres'], 10)).toEqual({ total: 1, best: [2] });
  expect(index.find(['nada'], 10)).toEqual({ total: 0, best: [] });
  expect(index.find([], 10)).toEqual({ total: 0, best: [] });
});

it('puts first what begins with the query, then what has it as a word', () => {
  const index = indexOf(['Fazenda marinha', 'BR | Mar aberto', 'Amargo', 'Mar']);
  expect(index.find(['mar'], 3)).toEqual({ total: 4, best: [3, 0, 1] });
});

it('asks for all the words, in any order', () => {
  const index = indexOf(['A ilha de agosto', 'Agosto', 'Ilha', 'Agosto na ilha']);
  expect(index.find(['agosto', 'ilha'], 10)).toEqual({ total: 2, best: [0, 3] });
});

it('counts right with several matches in one name and names in a row', () => {
  const index = indexOf(['ba ba', '', 'ba', 'x', 'baba']);
  expect(index.find(['ba'], 10)).toEqual({ total: 3, best: [0, 2, 4] });
});

it('agrees with the simple way of doing it', () => {
  const names = Array.from({ length: 3000 }, (_, i) => `Item ${(i * 7919) % 3001} ${i % 13}`);
  const index = indexOf(names.slice(0, 1000), names.slice(1000, 1001), names.slice(1001));
  for (const query of ['1', '12', '99', 'item 7', '300 1']) {
    const words = query.split(' ');
    const right = names.flatMap((name, place) =>
      words.every((word) => name.toLowerCase().includes(word)) ? [place] : [],
    );
    const { total, best } = index.find(words, 5000);
    expect(total).toBe(right.length);
    expect([...best].sort((a, b) => a - b)).toEqual(right);
  }
});
