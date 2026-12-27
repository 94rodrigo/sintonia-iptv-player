/** Block number, first row in it and number of rows. */
export type Part = readonly [block: number, start: number, count: number];

export interface Group {
  count: number;
  parts: Part[];
}

export interface Block {
  number: number;
  rows: string[];
}

export type Cell = string | number | null;

// Tabs and line breaks separate the cells and the rows.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f\u2028\u2029]+/g;
/** Longest address that is kept. Anything larger is not a real one. */
export const MAX_ADDRESS = 4096;
/** Longest name, group or identifier. */
export const MAX_NAME = 300;
export const cell = (value: Cell): string =>
  value === null ? '' : String(value).slice(0, MAX_ADDRESS).replace(CONTROL, ' ').trim();
/**
 * A copy of a short text. In V8, a piece cut from a larger text keeps all of
 * it in memory, and a name that is kept would hold a piece of the file.
 */
export const own = (text: string): string => ` ${text}`.slice(1);
/** One line of text for each item: small, and quick to read back. */
export const row = (cells: Cell[]): string => cells.map(cell).join('\t');

/** Rows of a block. A screen reads one block at a time, so it stays small. */
export const BLOCK_ROWS = 500;
/** Rows kept in memory while their groups do not fill a block. */
const MAX_WAITING = 20_000;
/** The same limit in characters, for lists with very long texts. */
const MAX_WAITING_SIZE = 8 * 1024 * 1024;

/**
 * Sorts rows that arrive in any order into blocks of one group each. The
 * leftovers of many small groups share blocks, so that a list with thousands
 * of groups does not become thousands of records.
 */
export class BlockBuilder<G extends Group> {
  private readonly groups = new Map<string, { group: G; rows: string[] }>();
  private ready: Block[] = [];
  private next = 0;
  private waiting = 0;
  private waitingSize = 0;

  /** Declares a group, whose counts and parts are filled in here. */
  group(key: string, group: G): void {
    this.groups.set(key, { group, rows: [] });
  }

  has(key: string): boolean {
    return this.groups.has(key);
  }

  add(key: string, line: string): void {
    const open = this.groups.get(key);
    if (!open) throw new Error('unknown group');
    open.rows.push(line);
    open.group.count += 1;
    this.waiting += 1;
    this.waitingSize += line.length;
    if (open.rows.length >= BLOCK_ROWS) {
      open.group.parts.push([this.write(open.rows), 0, open.rows.length]);
      this.waiting -= open.rows.length;
      this.waitingSize -= open.rows.reduce((sum, { length }) => sum + length, 0);
      open.rows = [];
    } else if (this.waiting >= MAX_WAITING || this.waitingSize >= MAX_WAITING_SIZE) {
      this.pack();
    }
  }

  /** Blocks that are complete since the last call. */
  take(): Block[] {
    const blocks = this.ready;
    this.ready = [];
    return blocks;
  }

  finish(): Block[] {
    this.pack();
    return this.take();
  }

  private write(rows: string[]): number {
    const number = this.next;
    this.next += 1;
    this.ready.push({ number, rows });
    return number;
  }

  private pack(): void {
    let shared: string[] = [];
    for (const open of this.groups.values()) {
      for (let from = 0; from < open.rows.length;) {
        const rows = open.rows.slice(from, from + BLOCK_ROWS - shared.length);
        open.group.parts.push([this.next, shared.length, rows.length]);
        shared = shared.concat(rows);
        from += rows.length;
        if (shared.length === BLOCK_ROWS) {
          this.write(shared);
          shared = [];
        }
      }
      open.rows = [];
    }
    if (shared.length > 0) this.write(shared);
    this.waiting = 0;
    this.waitingSize = 0;
  }
}
