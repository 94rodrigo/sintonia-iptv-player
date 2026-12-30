import type { Part } from '../domain/blocks';
import { decode, shelfOf, slice, type Categories, type Items, type Kind } from '../domain/catalog';
import { guideChannel, programmesIn, type GuideIndex, type Programme } from '../domain/guide';
import { BlockSource, type BlockSet, type Manifest } from './database';

/** Blocks kept in memory: enough to walk through a list in both directions. */
const KEPT = 24;

/** Reads blocks and keeps the latest ones. */
class Blocks {
  private readonly kept = new Map<number, Promise<string[]>>();

  private readonly source: BlockSource;

  constructor(database: IDBDatabase, manifest: Manifest, set: BlockSet) {
    this.source = new BlockSource(database, manifest, set);
  }

  close(): void {
    this.source.close();
  }

  async rows(parts: readonly Part[]): Promise<string[]> {
    const pieces = await Promise.all(
      parts.map(async ([number, start, count]) =>
        (await this.block(number)).slice(start, start + count),
      ),
    );
    return pieces.flat();
  }

  /** For who goes through everything once: nothing of it is kept. */
  async pass(parts: readonly Part[]): Promise<string[]> {
    const numbers = [...new Set(parts.map(([number]) => number))];
    const blocks = await this.source.rows(numbers);
    return parts.flatMap(([number, start, count]) =>
      (blocks[numbers.indexOf(number)] ?? []).slice(start, start + count),
    );
  }

  private block(number: number): Promise<string[]> {
    let block = this.kept.get(number);
    if (!block) {
      block = this.source.rows([number]).then(([rows = []]) => rows);
      block.catch(() => this.kept.delete(number));
    }
    // The last one used goes to the end of the line.
    this.kept.delete(number);
    this.kept.set(number, block);
    const [oldest] = this.kept.keys();
    if (this.kept.size > KEPT && oldest !== undefined) this.kept.delete(oldest);
    return block;
  }
}

/** Items read at a time while looking for one of them. */
const STRETCH = 200;
/** How far an update may take an item and still find it. */
const REACH = 4000;
/** Blocks read in one step by who goes through the whole list. */
const AT_ONCE = 16;

/** The second cell of the channels, films and series. */
function nameIn(line: string): string {
  const start = line.indexOf('\t') + 1;
  return line.slice(start, line.indexOf('\t', start));
}

/** A saved list. After an update it fails as `outdated`: open it again. Reads only the stretch that a screen asks for. */
export class CatalogReader<M extends Manifest & { categories: Categories }> {
  private readonly blocks: Blocks;

  constructor(
    database: IDBDatabase,
    readonly manifest: M,
  ) {
    this.blocks = new Blocks(database, manifest, 'catalogs');
  }

  /** Items of a category, or of the whole list when it is null. */
  count(kind: Kind, category: string | null = null): number {
    return this.in(kind, category).reduce((sum, { count }) => sum + count, 0);
  }

  async items<K extends Kind>(
    kind: K,
    category: string | null,
    start: number,
    count: number,
  ): Promise<Items[K][]> {
    const rows = await this.blocks.rows(slice(this.in(kind, category), start, count));
    return rows.map((line) => decode[kind](line));
  }

  /** Items from here and there of the whole list, read all at once. */
  async pick<K extends Kind>(kind: K, places: readonly number[]): Promise<Items[K][]> {
    const parts = places.flatMap((place) => slice(this.in(kind, null), place, 1));
    return (await this.blocks.pass(parts)).map((line) => decode[kind](line));
  }

  /**
   * Where an item is now, starting to look around the place where it was. Null
   * when it is not near, to not read the whole list.
   */
  async find(
    kind: Kind,
    category: string | null,
    id: string,
    near: number,
  ): Promise<number | null> {
    const count = this.count(kind, category);
    const middle = Math.max(0, Math.min(near, count - 1) - STRETCH / 2);
    for (let away = 0; away <= REACH; away += STRETCH) {
      for (const start of away === 0 ? [middle] : [middle + away, middle - away]) {
        if (start >= count || start + STRETCH <= 0) continue;
        const from = Math.max(0, start);
        const items = await this.items(kind, category, from, start + STRETCH - from);
        const found = items.findIndex((item) => item.id === id);
        if (found >= 0) return from + found;
      }
    }
    return null;
  }

  /** All the names of a kind, in the order of the whole list, piece by piece. */
  async *names(kind: 'channels' | 'movies' | 'series'): AsyncGenerator<string[]> {
    let parts: Part[] = [];
    const numbers = new Set<number>();
    const take = async () => {
      const rows = await this.blocks.pass(parts);
      parts = [];
      numbers.clear();
      return rows.map(nameIn);
    };
    for (const category of this.manifest.categories[kind]) {
      for (const part of category.parts) {
        parts.push(part);
        if (numbers.add(part[0]).size >= AT_ONCE) yield await take();
      }
    }
    if (parts.length > 0) yield await take();
  }

  /** Episodes of a series of an M3U list, in order. */
  async episodes(series: string): Promise<Items['episodes'][]> {
    const category = shelfOf(series);
    const all = await this.items('episodes', category, 0, this.count('episodes', category));
    return all
      .filter((episode) => episode.series === series)
      .sort((a, b) => a.season - b.season || a.episode - b.episode);
  }

  close(): void {
    this.blocks.close();
  }

  private in(kind: Kind, category: string | null) {
    const all = this.manifest.categories[kind];
    return category === null ? all : all.filter(({ id }) => id === category);
  }
}

/** A saved programme guide. */
export class GuideReader<M extends Manifest & GuideIndex> {
  private readonly blocks: Blocks;

  constructor(
    database: IDBDatabase,
    readonly manifest: M,
  ) {
    this.blocks = new Blocks(database, manifest, 'guides');
  }

  async programmes(channel: { guide: string; name: string }): Promise<Programme[]> {
    const guide = guideChannel(this.manifest, channel);
    if (guide === null) return [];
    const bucket = this.manifest.channels[guide];
    const parts = bucket === undefined ? [] : (this.manifest.buckets[bucket] ?? []);
    return programmesIn(await this.blocks.rows(parts), guide);
  }
  close(): void {
    this.blocks.close();
  }
}
