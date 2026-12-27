const QUOTE = 34;
const BACKSLASH = 92;
const OPEN_BRACE = 123;
const CLOSE_BRACE = 125;
const OPEN_BRACKET = 91;
const CLOSE_BRACKET = 93;
/** Larger than any real item: the answer is not a list of items. */
const MAX_OBJECT = 1024 * 1024;

/** The answer is neither a list nor an empty value, such as a web page. */
export class NotJson extends Error {
  override name = 'NotJson';
}

/**
 * Reads a list of objects piece by piece, one object at a time. An answer with
 * 50 thousand films would not fit in memory as a whole. Also takes an object
 * of objects, which some panels send instead of a list.
 */
export class JsonObjects {
  /** Items that were not valid JSON. */
  ignored = 0;
  private rest = '';
  /** Where the reading stopped inside `rest`. */
  private position = 0;
  private start = -1;
  private depth = 0;
  private inText = false;
  private opened = false;
  /** Whether there is anything inside, and whether any of it was an object. */
  private filled = false;
  private found = false;

  constructor(private readonly onObject: (value: Record<string, unknown>) => void) {}

  push(text: string): void {
    const all = this.rest + text;
    let index = this.position;
    if (!this.opened) {
      const first = all.search(/[^\s\uFEFF]/);
      if (first < 0) return;
      if (all[first] !== '[' && all[first] !== '{') {
        if (!/[nf"0]/.test(all[first] ?? '') || all.length > 1000) throw new NotJson();
        this.rest = all;
        return;
      }
      this.opened = true;
      index = first;
    }
    for (; index < all.length; index += 1) {
      const code = all.charCodeAt(index);
      if (this.inText) {
        if (code === BACKSLASH) index += 1;
        else if (code === QUOTE) this.inText = false;
      } else if (code === QUOTE) {
        this.inText = true;
        this.filled = true;
      } else if (code === OPEN_BRACE || code === OPEN_BRACKET) {
        if (this.depth > 0) this.filled = true;
        if (this.depth === 1 && code === OPEN_BRACE) this.start = index;
        this.depth += 1;
      } else if (code === CLOSE_BRACE || code === CLOSE_BRACKET) {
        this.depth -= 1;
        if (this.depth === 1 && this.start >= 0) {
          this.emit(all.slice(this.start, index + 1));
          this.start = -1;
        }
      }
    }
    const kept = this.start < 0 ? all.length : this.start;
    this.rest = all.slice(kept);
    // Past the end when the piece stopped right after a backslash.
    this.position = index - kept;
    if (this.start >= 0) this.start = 0;
    if (this.rest.length > MAX_OBJECT) throw new NotJson();
  }

  /**
   * False when the answer was cut in the middle, did not come at all, or has
   * something other than items, such as `{"error":"busy"}`.
   */
  end(): boolean {
    if (this.opened) return this.depth === 0 && (this.found || !this.filled);
    // Ways of saying that there is nothing.
    return /^(null|false|""|0)$/.test(this.rest.replace(/^\uFEFF/, '').trim());
  }

  private emit(text: string): void {
    this.found = true;
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {
      this.ignored += 1;
      return;
    }
    this.onObject(value as Record<string, unknown>);
  }
}
