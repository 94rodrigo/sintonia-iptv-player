import type { Programme } from './guide';

const MAX_ELEMENT = 256 * 1024;
const MAX_DESCRIPTION = 300;
const MAX_TITLE = 200;
const MAX_NAMES = 20;
const MAX_TAG = 4096;
const NAMED = new Map([
  ['amp', '&'],
  ['lt', '<'],
  ['gt', '>'],
  ['quot', '"'],
  ['apos', "'"],
]);

function character(code: number): string {
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
}

const CDATA = '<![CDATA[';

const unescaped = (text: string): string =>
  text
    .replace(/<[^<>]*>/g, '')
    .replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|(\w{1,10}));/gi, (all, decimal, hex, name) => {
      if (decimal) return character(Number(decimal));
      if (hex) return character(parseInt(hex as string, 16));
      return NAMED.get(name as string) ?? (all as string);
    });

/** Text of an element, with entities and CDATA solved. */
export function plainText(source: string): string {
  // Most texts are plain, and a guide has hundreds of thousands of them.
  if (!/[&<]/.test(source)) return source.replace(/\s+/g, ' ').trim();
  let text = '';
  let from = 0;
  for (;;) {
    const start = source.indexOf(CDATA, from);
    const end = start < 0 ? -1 : source.indexOf(']]>', start);
    if (end < 0) break;
    text += unescaped(source.slice(from, start)) + source.slice(start + CDATA.length, end);
    from = end + 3;
  }
  return (text + unescaped(source.slice(from))).replace(/\s+/g, ' ').trim();
}

/** `20261227180000 -0300`. Without a zone, the time is in UTC. */
export function parseTime(value: string): number | null {
  const found = /^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)(\d\d)?\s*(?:([+-])(\d\d):?(\d\d))?/.exec(value);
  if (!found) return null;
  const [, year, month, day, hour, minute, second = '0', sign, hours, minutes] = found;
  const time = Date.UTC(
    Number(year),
    Number(month) - 1,
    Number(day),
    Number(hour),
    Number(minute),
    Number(second),
  );
  const offset = sign ? (Number(hours) * 60 + Number(minutes)) * 60_000 : 0;
  return sign === '-' ? time + offset : time - offset;
}

const attributePattern = (name: string) => new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`);
const ID = attributePattern('id');
const CHANNEL = attributePattern('channel');
const START = attributePattern('start');
const STOP = attributePattern('stop');

function find(source: string, pattern: RegExp): string {
  const found = pattern.exec(source);
  return plainText(found?.[1] ?? found?.[2] ?? '');
}

/** Contents of every element with a name. Reads the source only once. */
function* elements(source: string, name: string): Generator<string> {
  let from = 0;
  for (;;) {
    const start = source.indexOf(`<${name}`, from);
    const open = start < 0 ? -1 : source.indexOf('>', start);
    const end = open < 0 ? -1 : source.indexOf(`</${name}>`, open);
    if (end < 0) return;
    from = end + name.length + 3;
    // Not `<title-extra>`.
    if (/[\s>]/.test(source[start + name.length + 1] ?? '')) yield source.slice(open + 1, end);
  }
}

const first = (source: string, name: string, limit: number): string => {
  for (const content of elements(source, name)) return cut(plainText(content), limit);
  return '';
};

const cut = (text: string, limit: number) =>
  text.length > limit ? `${text.slice(0, limit - 1).trim()}…` : text;

interface Handlers {
  onChannel: (id: string, names: string[]) => void;
  /** Skips the rest of a programme that nobody will see. */
  follows: (channel: string) => boolean;
  covers: (start: number, stop: number) => boolean;
  onProgramme: (channel: string, programme: Programme) => void;
}

/** Reads a programme guide in pieces of any size, without keeping the file. */
export class XmltvReader {
  /** Whether the file is a guide at all. */
  valid = false;
  ignored = 0;
  private rest = '';

  constructor(private readonly handlers: Handlers) {}

  push(text: string): void {
    const all = this.rest + text;
    let from = 0;
    if (!this.valid) this.valid = /<(tv|channel|programme)[\s>]/.test(all);
    for (;;) {
      const start = this.next(all, from);
      if (start < 0) {
        // Enough to find a tag that was split between two pieces.
        from = Math.max(from, all.length - 12);
        break;
      }
      const name = all.startsWith('<channel', start) ? 'channel' : 'programme';
      const open = all.indexOf('>', start);
      if (open < 0) {
        from = start;
        break;
      }
      if (all[open - 1] === '/') {
        from = open + 1;
        continue;
      }
      const end = all.indexOf(`</${name}>`, open);
      if (end < 0) {
        from = start;
        break;
      }
      if (open - start > MAX_TAG || end - open > MAX_ELEMENT) this.ignored += 1;
      else this.read(name, all.slice(start, open + 1), all.slice(open + 1, end));
      from = end + name.length + 3;
    }
    this.rest = all.slice(from);
    if (this.rest.length > MAX_ELEMENT) {
      this.rest = '';
      this.ignored += 1;
    }
  }

  private next(all: string, from: number): number {
    const pattern = /<(?:channel|programme)[\s>]/g;
    pattern.lastIndex = from;
    return pattern.exec(all)?.index ?? -1;
  }

  private read(name: 'channel' | 'programme', tag: string, body: string): void {
    if (name === 'channel') {
      const names = [...elements(body, 'display-name')].slice(0, MAX_NAMES);
      const texts = names.map((name) => cut(plainText(name), MAX_TITLE));
      this.handlers.onChannel(find(tag, ID), texts);
      return;
    }
    const channel = find(tag, CHANNEL);
    if (channel !== '' && !this.handlers.follows(channel)) return;
    const start = parseTime(find(tag, START));
    const end = find(tag, STOP);
    // Optional in the format. Without it, the length is zero until it is read.
    const stop = end === '' ? start : parseTime(end);
    if (channel === '' || start === null || stop === null || (end !== '' && stop <= start)) {
      this.ignored += 1;
      return;
    }
    if (!this.handlers.covers(start, stop)) return;
    const title = first(body, 'title', MAX_TITLE);
    if (title === '') {
      this.ignored += 1;
      return;
    }
    const description = first(body, 'desc', MAX_DESCRIPTION);
    this.handlers.onProgramme(channel, { start, stop, title, description });
  }
}
