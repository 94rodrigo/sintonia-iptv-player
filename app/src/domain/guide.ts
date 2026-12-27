import { BlockBuilder, own, row, type Block, type Group, type Part } from './blocks';

export interface Programme {
  start: number;
  stop: number;
  title: string;
  description: string;
}

interface Named {
  guide: string;
  name: string;
}

const HOUR = 60 * 60 * 1000;
/** Programmes that end before this are never shown. */
const PAST = 3 * HOUR;
const FUTURE = 36 * HOUR;
/** Neighbours in the list share a bucket, so one screen reads few blocks. */
const BUCKET_CHANNELS = 32;
/** Far more than a real guide has inside the window. */
const MAX_PROGRAMMES = 400_000;

const MAX_SAME_NAME = 20;

const QUALITY = /\b(4k|8k|uhd|fhd|hd|sd|h\.?26[45]|hevc)\b/g;

/** `Canal Um FHD` and `canal um` are the same channel. */
export function nameKey(name: string): string {
  const plain = name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  const letters = (text: string) => text.replace(/[^\p{L}\p{N}+]/gu, '');
  // A channel whose whole name is "4K" keeps it.
  return letters(plain.replace(QUALITY, ' ')) || letters(plain);
}

const idKey = (id: string) => id.trim().replace(/\s+/g, ' ').toLowerCase();

export interface GuideIndex {
  /** Bucket of each channel of the guide. */
  channels: Record<string, number>;
  /** Channel of the guide for each channel name. */
  names: Record<string, string>;
  buckets: Record<number, Part[]>;
}

/** Keeps only the programmes of the channels in the list, near the present. */
export class GuideBuilder {
  programmes = 0;
  /** Saves only the titles from here on, when the guide is too large. */
  brief = false;
  private readonly ids = new Map<string, number>();
  private readonly byName = new Map<string, number>();
  /** Channels of the guide that were matched by name. */
  private readonly matched = new Map<string, number>();
  private readonly found = new Map<string, number>();
  /** Channels of the guide with each name, some of which have no programmes. */
  private readonly names = new Map<string, string[]>();
  private readonly buckets = new Map<number, Group>();
  private readonly blocks = new BlockBuilder<Group>();
  private readonly from: number;
  private readonly to: number;

  constructor(channels: Iterable<Named>, now: number) {
    let order = 0;
    for (const { guide, name } of channels) {
      const id = idKey(guide);
      if (id && !this.ids.has(id)) this.ids.set(id, order);
      const key = nameKey(name);
      if (key && !this.byName.has(key)) this.byName.set(key, order);
      order += 1;
    }
    this.from = now - PAST;
    this.to = now + FUTURE;
  }

  channel(id: string, names: readonly string[]): void {
    const guide = idKey(id);
    for (const name of names) {
      const key = nameKey(name);
      const order = this.byName.get(key);
      const same = this.names.get(key) ?? [];
      if (order === undefined || same.length >= MAX_SAME_NAME) continue;
      this.names.set(own(key), [...same, own(guide)]);
      this.matched.set(own(guide), order);
    }
  }

  /** Whether the channel is in the list. */
  follows(id: string): boolean {
    return this.order(idKey(id)) !== undefined;
  }

  /** Whether the time is near enough to be shown. */
  covers(start: number, stop: number): boolean {
    return stop > this.from && start < this.to && this.programmes < MAX_PROGRAMMES;
  }

  add(id: string, { start, stop, title, description }: Programme): void {
    const guide = idKey(id);
    const order = this.order(guide);
    if (order === undefined) return;
    const bucket = Math.floor(order / BUCKET_CHANNELS);
    const key = String(bucket);
    if (!this.blocks.has(key)) {
      const group = { count: 0, parts: [] };
      this.buckets.set(bucket, group);
      this.blocks.group(key, group);
    }
    if (!this.found.has(guide)) this.found.set(own(guide), bucket);
    this.programmes += 1;
    const minutes = [start, stop].map((time) => Math.round(time / 60_000));
    this.blocks.add(key, row([guide, ...minutes, title, this.brief ? '' : description]));
  }

  take(): Block[] {
    return this.blocks.take();
  }

  finish(): Block[] {
    return this.blocks.finish();
  }

  /** Call after `finish`. */
  index(): GuideIndex {
    const parts = [...this.buckets].map(([bucket, group]) => [bucket, group.parts] as const);
    const names = [...this.names].flatMap(([name, guides]) => {
      const guide = guides.find((candidate) => this.found.has(candidate));
      return guide === undefined ? [] : [[name, guide] as const];
    });
    return {
      channels: Object.fromEntries(this.found),
      names: Object.fromEntries(names),
      buckets: Object.fromEntries(parts),
    };
  }

  private order(guide: string): number | undefined {
    return this.ids.get(guide) ?? this.matched.get(guide);
  }
}

/** The channel of the guide that matches one of the list, or null. */
export function guideChannel(index: GuideIndex, { guide, name }: Named): string | null {
  const id = idKey(guide);
  if (id && Object.hasOwn(index.channels, id)) return id;
  const key = nameKey(name);
  return Object.hasOwn(index.names, key) ? (index.names[key] ?? null) : null;
}

const UNKNOWN_LENGTH = 60 * 60_000;

/** The programmes of one channel among the rows of its bucket, in order. */
export function programmesIn(rows: readonly string[], guide: string): Programme[] {
  const programmes = rows
    .filter((line) => line.startsWith(`${guide}\t`))
    .map((line) => {
      const [, start, stop, title = '', description = ''] = line.split('\t');
      return { start: Number(start) * 60_000, stop: Number(stop) * 60_000, title, description };
    })
    .sort((a, b) => a.start - b.start);
  // Some guides do not say the end: it is the start of the next one.
  return programmes.map((programme, index) => {
    if (programme.stop > programme.start) return programme;
    const next = programmes.slice(index + 1).find(({ start }) => start > programme.start);
    return { ...programme, stop: next?.start ?? programme.start + UNKNOWN_LENGTH };
  });
}

/** What is on now and what comes next. */
export function nowAndNext(
  programmes: readonly Programme[],
  now: number,
): { current: Programme | null; next: Programme | null } {
  const current = programmes.find(({ start, stop }) => start <= now && stop > now) ?? null;
  const next = programmes.find(({ start }) => start > now) ?? null;
  return { current, next };
}
