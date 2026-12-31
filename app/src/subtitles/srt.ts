/** What is said, and when. In seconds. */
export interface Cue {
  start: number;
  end: number;
  lines: readonly string[];
}

const TIME = '(?:(\\d{1,3}):)?(\\d{1,2}):(\\d{1,2})(?:[,.:](\\d{1,6}))?';
/** Also reads WebVTT, and what some programs write in a way of their own. */
const TIMES = new RegExp(`^\\s*${TIME}\\s*-->\\s*${TIME}`);
/** Far beyond any film. */
const MAX_CUES = 20_000;
const MAX_LINES = 4;
const MAX_LINE = 200;
/** Codes included. Files come from anybody, and a line may have millions of letters. */
const MAX_RAW_LINE = 1000;
/** At the same moment. */
const MAX_SHOWN = 6;

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  '#39': "'",
  apos: "'",
  nbsp: ' ',
};

function seconds(parts: readonly (string | undefined)[]): number {
  const [hours = '0', minutes = '0', whole = '0', part = '0'] = parts;
  return Number(hours) * 3600 + Number(minutes) * 60 + Number(whole) + Number(`0.${part}`);
}

/** Only the words: colors and positions of the file would fight with those of the user. */
const clean = (text: string): string =>
  text
    .replace(/\{\\[^{}]*\}/g, '')
    .replace(/<\/?[a-z][^<>]*>/gi, '')
    .replace(/&(#39|[a-z]+);/gi, (whole, name: string) => ENTITIES[name.toLowerCase()] ?? whole)
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_LINE);

/** The lines of a subtitle file, in order. Skips what makes no sense. */
export function readCues(file: string): Cue[] {
  const cues: Cue[] = [];
  let times: { start: number; end: number } | null = null;
  let texts: string[] = [];
  const close = () => {
    if (!times || times.end <= times.start) return;
    const lines = texts
      .flatMap((text) => text.split('\\N'))
      .map(clean)
      .filter(Boolean)
      .slice(0, MAX_LINES);
    if (lines.length > 0) cues.push({ ...times, lines });
  };
  // Some programs convert the line endings of Windows twice.
  for (const whole of file.split(/\r?\r\n|\n|\r/)) {
    const line = whole.slice(0, MAX_RAW_LINE);
    const found = TIMES.exec(line);
    if (!found && !line.includes('-->')) {
      texts.push(line);
      continue;
    }
    // The number of this one, which is not something that somebody said.
    if (/^\s*\d+\s*$/.test(texts[texts.length - 1] ?? '')) texts.pop();
    close();
    if (cues.length >= MAX_CUES) return cues;
    // Without a time that makes sense, there is no moment to show the words.
    times = found && { start: seconds(found.slice(1, 5)), end: seconds(found.slice(5, 9)) };
    texts = [];
  }
  close();
  return cues.sort((a, b) => a.start - b.start);
}

const NOTHING: readonly string[] = [];

/** What is on the screen at a moment. */
export function linesAt(cues: readonly Cue[], moment: number): readonly string[] {
  let from = 0;
  let to = cues.length;
  while (from < to) {
    const middle = (from + to) >> 1;
    if ((cues[middle]?.start ?? Infinity) <= moment) from = middle + 1;
    else to = middle;
  }
  // A sign may stay on the screen while a lot is said over it.
  const shown: Cue[] = [];
  for (let index = from - 1; index >= 0 && shown.length < MAX_SHOWN; index -= 1) {
    const cue = cues[index];
    if (cue && cue.end > moment) shown.unshift(cue);
  }
  if (shown.length === 0) return NOTHING;
  return shown.length === 1 ? (shown[0]?.lines ?? NOTHING) : shown.flatMap(({ lines }) => lines);
}
