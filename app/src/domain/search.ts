/** The same text without accents, capitals or letters in disguise, such as ᴴᴰ. */
export const simplify = (text: string): string =>
  text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

/** One letter is in almost every name. */
const MIN_QUERY = 2;

/** The words to look for. None when the text is still too short. */
export function wordsOf(query: string): string[] {
  const words = simplify(query)
    .split(/\s+/)
    .filter((word) => word !== '');
  return words.join('').length < MIN_QUERY ? [] : words;
}

export interface Matches {
  total: number;
  /** Places of the best ones, which begin with what was typed. */
  best: number[];
}

/**
 * Names of a whole list. They stay in a few long texts, since a text for each
 * of 200 thousand names would take much more memory.
 */
export class NameIndex {
  private readonly pieces: { text: string; first: number }[] = [];
  private count = 0;

  add(names: readonly string[]): void {
    // Each name is between two line breaks, which no name has.
    this.pieces.push({ text: simplify(`\n${names.join('\n')}\n`), first: this.count });
    this.count += names.length;
  }

  /** Names with all the words, in any order. */
  find(words: readonly string[], limit: number): Matches {
    const ranks: number[][] = [[], [], []];
    let total = 0;
    const [longest = '', ...others] = [...words].sort((a, b) => b.length - a.length);
    if (longest === '') return { total, best: [] };
    const whole = words.join(' ');
    for (const { text, first } of this.pieces) {
      let line = -1;
      let cursor = 0;
      for (let at = text.indexOf(longest); at >= 0;) {
        const end = text.indexOf('\n', at);
        // Counts the names passed since the last match.
        let start = cursor;
        for (let next = cursor; next < at; next = text.indexOf('\n', next + 1)) {
          start = next;
          line += 1;
        }
        cursor = end;
        const name = text.slice(start + 1, end);
        if (others.every((word) => name.includes(word))) {
          total += 1;
          const rank = ranks[rankOf(name, whole)];
          if (rank && rank.length < limit) rank.push(first + line);
        }
        at = text.indexOf(longest, end);
      }
    }
    return { total, best: ranks.flat().slice(0, limit) };
  }
}

function rankOf(name: string, query: string): number {
  if (name.startsWith(query)) return 0;
  const at = name.indexOf(query);
  // Lists put marks before the name, such as `BR | ` or `[4K] `.
  return at > 0 && /[^\p{L}\d]/u.test(name[at - 1] ?? '') ? 1 : 2;
}
