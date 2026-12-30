import { BlockBuilder, cell, own, row, type Block, type Group, type Part } from './blocks';
import { Failure } from './failure';
import { hash } from './hash';

/** Episodes exist here only for M3U: in Xtream they come with each series. */
export const KINDS = ['channels', 'movies', 'series', 'episodes'] as const;
export type Kind = (typeof KINDS)[number];

export interface Channel {
  id: string;
  name: string;
  logo: string;
  number: number | null;
  /** `tvg-id` in M3U, `epg_channel_id` in Xtream. */
  guide: string;
  /** Empty in Xtream: that address is built when it is needed. */
  url: string;
}

export interface Movie {
  id: string;
  name: string;
  logo: string;
  rating: number | null;
  year: number | null;
  extension: string;
  url: string;
}

export interface Series {
  id: string;
  name: string;
  logo: string;
  rating: number | null;
  year: number | null;
}

export interface Episode {
  id: string;
  series: string;
  season: number;
  episode: number;
  name: string;
  logo: string;
  url: string;
}

export interface Items {
  channels: Channel;
  movies: Movie;
  series: Series;
  episodes: Episode;
}

export interface Category extends Group {
  id: string;
  /** As the provider wrote it. Empty when the provider gave none. */
  name: string;
}

export type Categories = Record<Kind, Category[]>;

const toNumber = (text: string | undefined): number | null => (text ? Number(text) : null);

/** One line of text for each item: small, and quick to read back. */
export const encode: { [K in Kind]: (item: Items[K]) => string } = {
  channels: ({ id, name, logo, number, guide, url }) => row([id, name, logo, number, guide, url]),
  movies: ({ id, name, logo, rating, year, extension, url }) =>
    row([id, name, logo, rating, year, extension, url]),
  series: ({ id, name, logo, rating, year }) => row([id, name, logo, rating, year]),
  episodes: ({ id, series, season, episode, name, logo, url }) =>
    row([id, series, season, episode, name, logo, url]),
};

export const decode: { [K in Kind]: (line: string) => Items[K] } = {
  channels: (line) => {
    const [id = '', name = '', logo = '', number, guide = '', url = ''] = line.split('\t');
    return { id, name, logo, number: toNumber(number), guide, url };
  },
  movies: (line) => {
    const [id = '', name = '', logo = '', rating, year, extension = '', url = ''] =
      line.split('\t');
    return { id, name, logo, rating: toNumber(rating), year: toNumber(year), extension, url };
  },
  series: (line) => {
    const [id = '', name = '', logo = '', rating, year] = line.split('\t');
    return { id, name, logo, rating: toNumber(rating), year: toNumber(year) };
  },
  episodes: (line) => {
    const [id = '', series = '', season, episode, name = '', logo = '', url = ''] =
      line.split('\t');
    return { id, series, season: Number(season), episode: Number(episode), name, logo, url };
  },
};

/** A copy that does not hold the block it was read from. For what is kept. */
export const ownItem = <T extends Items[Kind]>(item: T): T =>
  Object.fromEntries(
    Object.entries(item).map(([field, value]: [string, unknown]) => [
      field,
      typeof value === 'string' ? own(value) : value,
    ]),
  ) as unknown as T;

/** The largest real lists have around 200 thousand items and 5 thousand groups. */
const MAX_ITEMS = 400_000;
const MAX_CATEGORIES = 20_000;

const SHELVES = 64;

/**
 * Where the episodes of a series are. They have their own groups, so that
 * opening one series does not read all the others of its category.
 */
export const shelfOf = (series: string): string => String(parseInt(hash(series), 36) % SHELVES);

/** Groups the items by category, whatever the order they arrive in. */
export class CatalogBuilder {
  readonly categories: Categories = { channels: [], movies: [], series: [], episodes: [] };
  private items = 0;
  private readonly known = new Set<string>();
  private readonly blocks = new BlockBuilder<Category>();

  /** Declares a category, which keeps the order of the provider. */
  category(kind: Kind, id: string, name: string): string {
    const key = own(`${kind}\n${id}`);
    if (!this.known.has(key)) {
      if (this.known.size >= MAX_CATEGORIES) throw new Failure('too-large');
      this.known.add(key);
      const category = { id: own(id), name: own(cell(name)), count: 0, parts: [] };
      this.categories[kind].push(category);
      this.blocks.group(key, category);
    }
    return key;
  }

  add<K extends Kind>(kind: K, category: string, item: Items[K], categoryName = ''): void {
    this.items += 1;
    if (this.items > MAX_ITEMS) throw new Failure('too-large');
    this.blocks.add(this.category(kind, category, categoryName), encode[kind](item));
  }

  /** Blocks that are complete since the last call. */
  take(): Block[] {
    return this.blocks.take();
  }

  /** Closes everything and drops the categories that stayed empty. */
  finish(): Block[] {
    const blocks = this.blocks.finish();
    for (const kind of KINDS) {
      this.categories[kind] = this.categories[kind].filter(({ count }) => count > 0);
    }
    return blocks;
  }
}

/** Parts that hold the rows from `start` on, in the order of the categories. */
export function slice(categories: readonly Category[], start: number, count: number): Part[] {
  const found: Part[] = [];
  let skip = start;
  let left = count;
  for (const category of categories) {
    if (left <= 0) break;
    if (skip >= category.count) {
      skip -= category.count;
      continue;
    }
    for (const [block, first, size] of category.parts) {
      if (left <= 0) break;
      if (skip >= size) {
        skip -= size;
        continue;
      }
      const taken = Math.min(size - skip, left);
      found.push([block, first + skip, taken]);
      left -= taken;
      skip = 0;
    }
  }
  return found;
}
