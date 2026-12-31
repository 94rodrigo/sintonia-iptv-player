import { isLocal, mayReachHome, secretsOf } from '../domain/address';
import { CatalogBuilder, KINDS, type Categories, type Channel, type Kind } from '../domain/catalog';
import { Failure, toFailure } from '../domain/failure';
import { GuideBuilder, type GuideIndex } from '../domain/guide';
import { JsonObjects } from '../domain/jsonObjects';
import { m3uSorter, M3uReader } from '../domain/m3u';
import type { Profile } from '../domain/profile';
import * as xtream from '../domain/xtream';
import { XmltvReader } from '../domain/xmltv';
import { CatalogReader } from './catalogReader';
import { BlockWriter, read, readAll, type Manifest } from './database';
import { readJson, readText, type RequestOptions } from './http';

export interface CatalogManifest extends Manifest {
  categories: Categories;
  /** Entries that could not be read. */
  ignored: number;
  /** Guide that the list names, or empty. */
  guide: string;
  account: xtream.AccountInfo | null;
  /** The server led to an address without encryption. */
  insecure: boolean;
}

export interface GuideManifest extends Manifest, GuideIndex {
  programmes: number;
  /** False when the guide did not fit, and the last channels have none. */
  complete: boolean;
}

export interface Progress {
  channels: number;
  movies: number;
  series: number;
  programmes: number;
  /** Bytes received. */
  received: number;
  /** Milliseconds waiting for the network, and saving. The rest is reading. */
  waiting: number;
  saving: number;
}

export interface Job {
  profile: Profile;
  proxy: string | null;
  /** Where a list without an address is, for this time only. */
  source: string | null;
  now: number;
}

type OnProgress = (progress: Progress) => void;

export interface Limits {
  signal?: AbortSignal;
  rest?: () => Promise<void>;
}

/** Counts what comes from the network, for the progress. */
function meter({ signal, rest }: Limits, proxy: string | null, limit: number) {
  const spent = { received: 0, waiting: 0 };
  const route = { insecure: false };
  const options: RequestOptions = {
    signal,
    rest,
    proxy,
    limit,
    onBytes: (bytes) => {
      spent.received += bytes;
    },
    onWait: (ms) => {
      spent.waiting += ms;
    },
    onInsecure: () => {
      route.insecure = true;
    },
  };
  return { spent, route, options };
}

const total = (categories: Categories, kind: Kind) =>
  categories[kind].reduce((sum, { count }) => sum + count, 0);

/**
 * Saves a new generation next to the valid one, and only then takes its
 * place. Whoever calls this sweeps the one that is left over.
 */
async function replace<M extends Manifest>(
  database: IDBDatabase,
  owner: Profile,
  set: 'catalogs' | 'guides',
  work: (writer: BlockWriter) => Promise<Omit<M, keyof Manifest>>,
  now: number,
): Promise<M> {
  try {
    const { id: profile } = owner;
    const previous = await read<Manifest>(database, set, profile);
    const generation = (previous?.generation ?? 0) + 1;
    const base: Manifest = { profile, generation, updatedAt: now, bytes: 0 };
    const writer = await BlockWriter.create(database, base, set);
    try {
      const content = await work(writer);
      const manifest = { ...content, ...base, bytes: writer.bytes } as M;
      await writer.commit(manifest, owner);
      return manifest;
    } finally {
      writer.close();
    }
  } catch (error) {
    throw toFailure(error);
  }
}

/** Whoever sends a file may have locked the phone for a moment. */
const FILE_PATIENCE_MS = 3 * 60 * 1000;

async function readM3u(
  { profile, source }: Job,
  options: RequestOptions,
  builder: CatalogBuilder,
  save: () => Promise<void>,
) {
  const reader = new M3uReader(m3uSorter(builder, secretsOf(profile)));
  const pieces =
    source === null
      ? readText(profile.address.trim(), options)
      : readText(source, { ...options, patience: FILE_PATIENCE_MS });
  for await (const text of pieces) {
    reader.push(text);
    await save();
  }
  reader.end();
  return { ignored: reader.ignored, guide: reader.guide, account: null };
}

/** Reads a list of items one by one. Returns how many were not valid JSON. */
async function readItems(
  address: string,
  options: RequestOptions,
  onItem: (raw: xtream.Raw) => void,
  save: () => Promise<void>,
): Promise<number> {
  const reader = new JsonObjects(onItem);
  try {
    for await (const text of readText(address, options)) {
      reader.push(text);
      await save();
    }
  } catch (error) {
    // Panels without films or series may answer that the list does not exist.
    // If there were some before, `refuseEmptied` keeps them.
    if (error instanceof Failure && error.status === 404) return 0;
    throw error;
  }
  if (!reader.end()) throw new Failure('interrupted');
  return reader.ignored;
}

/** The account again instead of the items: it is no longer accepted. */
function refuseAccount(raw: xtream.Raw): void {
  if ('auth' in raw) throw new Failure('credentials');
}

async function readXtream(
  { profile, now }: Job,
  options: RequestOptions,
  builder: CatalogBuilder,
  save: () => Promise<void>,
) {
  const account = xtream.readAccount(await readJson(xtream.apiUrl(profile), options), now);
  if (typeof account === 'string') throw new Failure(account);
  let ignored = 0;
  const section = async <K extends 'channels' | 'movies' | 'series'>(
    kind: K,
    categories: xtream.Action,
    items: xtream.Action,
    add: (raw: xtream.Raw, category: string) => boolean,
  ) => {
    const onCategory = (raw: xtream.Raw) => {
      refuseAccount(raw);
      const category = xtream.readCategory(raw);
      if (category) builder.category(kind, category.id, category.name);
    };
    await readItems(xtream.apiUrl(profile, categories), options, onCategory, save);
    const onItem = (raw: xtream.Raw) => {
      if (add(raw, xtream.categoryOf(raw))) return;
      refuseAccount(raw);
      ignored += 1;
    };
    // Apart: `ignored += await ...` would forget what `onItem` counts meanwhile.
    const broken = await readItems(xtream.apiUrl(profile, items), options, onItem, save);
    ignored += broken;
  };
  await section('channels', 'get_live_categories', 'get_live_streams', (raw, category) => {
    const channel = xtream.readChannel(raw);
    if (channel) builder.add('channels', category, channel);
    return channel !== null;
  });
  await section('movies', 'get_vod_categories', 'get_vod_streams', (raw, category) => {
    const movie = xtream.readMovie(raw);
    if (movie) builder.add('movies', category, movie);
    return movie !== null;
  });
  await section('series', 'get_series_categories', 'get_series', (raw, category) => {
    const series = xtream.readSeries(raw);
    if (series) builder.add('series', category, series);
    return series !== null;
  });
  return { ignored, guide: '', account };
}

/** A list of 200 thousand items has around 50 MB. */
const MAX_LIST_BYTES = 400 * 1024 * 1024;

/**
 * A panel in trouble may answer an empty list. Better an old section than one
 * that disappears: if it really ended, the user can delete the list and add it
 * again.
 */
function refuseEmptied(previous: CatalogManifest | undefined, categories: Categories): void {
  for (const kind of ['channels', 'movies', 'series'] as const) {
    const had = previous ? total(previous.categories, kind) : 0;
    if (had > 0 && total(categories, kind) === 0) {
      throw new Failure('interrupted');
    }
  }
}

/**
 * Downloads a list and puts it in the place of the previous one, which stays
 * as it was if anything goes wrong.
 */
export function importCatalog(
  database: IDBDatabase,
  job: Job,
  onProgress: OnProgress = () => undefined,
  limits: Limits = {},
): Promise<CatalogManifest> {
  const previous = read<CatalogManifest>(database, 'catalogs', job.profile.id);
  return replace<CatalogManifest>(
    database,
    job.profile,
    'catalogs',
    async (writer) => {
      const builder = new CatalogBuilder();
      const { spent, route, options } = meter(limits, job.proxy, MAX_LIST_BYTES);
      const { categories } = builder;
      const save = async () => {
        await writer.write(builder.take(), limits.rest);
        onProgress({
          channels: total(categories, 'channels'),
          movies: total(categories, 'movies'),
          series: total(categories, 'series'),
          programmes: 0,
          saving: writer.ms,
          ...spent,
        });
      };
      const readList = job.profile.type === 'xtream' ? readXtream : readM3u;
      const found = await readList(job, options, builder, save);
      if (job.profile.type === 'xtream') refuseEmptied(await previous, categories);
      await writer.write(builder.finish(), limits.rest);
      if (KINDS.every((kind) => categories[kind].length === 0)) throw new Failure('empty');
      return { categories, ...found, ...route };
    },
    job.now,
  );
}

/** Where the programme guide of a list comes from. Empty when there is none. */
export function guideAddress(profile: Profile, catalog: CatalogManifest): string {
  if (profile.guide.trim()) return profile.guide.trim();
  if (profile.type === 'xtream') return xtream.panelGuide(profile);
  // A list from the internet has no business with the devices of the home.
  return isLocal(catalog.guide) && !isLocal(profile.address) ? '' : catalog.guide;
}

/** Leaves room for the lists: the whole app has 36 MB on this TV. */
const MAX_GUIDE_BYTES = 8 * 1024 * 1024;
const MIN_GUIDE_BYTES = 2 * 1024 * 1024;
const MAX_PREFACE = 1024 * 1024;
/** Some lists have 60 thousand, and the TV would stop for all of them. */
const CHANNELS_AT_ONCE = 2000;
/** Text of the guide that is read, most of which is thrown away. */
const MAX_GUIDE_TEXT = 1024 * 1024 * 1024;

/** Several lists share the space that one alone would have. */
async function guideLimit(database: IDBDatabase): Promise<number> {
  const profiles = await readAll(database, 'profiles');
  return Math.max(MIN_GUIDE_BYTES, MAX_GUIDE_BYTES / Math.max(1, profiles.length));
}

/** Downloads the guide of a list that is already saved. */
export async function importGuide(
  database: IDBDatabase,
  job: Job,
  onProgress: OnProgress = () => undefined,
  limits: Limits = {},
): Promise<GuideManifest> {
  const catalog = await read<CatalogManifest>(database, 'catalogs', job.profile.id);
  if (!catalog) throw new Failure('empty');
  const address = guideAddress(job.profile, catalog);
  if (!address) throw new Failure('empty');
  const reader = new CatalogReader(database, catalog);
  const channels: Channel[] = [];
  try {
    const count = reader.count('channels');
    for (let from = 0; from < count; from += CHANNELS_AT_ONCE) {
      await limits.rest?.();
      channels.push(...(await reader.items('channels', null, from, CHANNELS_AT_ONCE)));
    }
  } finally {
    reader.close();
  }
  return replace<GuideManifest>(
    database,
    job.profile,
    'guides',
    async (writer) => {
      const builder = new GuideBuilder(channels, job.now);
      const xmltv = new XmltvReader({
        onChannel: (id, names) => builder.channel(id, names),
        follows: (id) => builder.follows(id),
        covers: (start, stop) => builder.covers(start, stop),
        onProgramme: (id, programme) => builder.add(id, programme),
      });
      const { spent, options } = meter(limits, job.proxy, MAX_GUIDE_TEXT);
      const limit = await guideLimit(database);
      // The user chose the others: only the list may name one with bad intentions.
      const isForeign = address === catalog.guide && !mayReachHome(address, job.profile.address);
      let complete = true;
      let size = 0;
      for await (const text of readText(address, { ...options, isForeign })) {
        xmltv.push(text);
        await writer.write(builder.take(), limits.rest);
        const { programmes } = builder;
        onProgress({
          channels: channels.length,
          movies: 0,
          series: 0,
          programmes,
          saving: writer.ms,
          ...spent,
        });
        // Titles matter more than descriptions, so those go first.
        builder.brief = writer.bytes > limit / 2;
        size += text.length;
        // A video in the place of the guide would go on forever.
        if (!xmltv.valid && size > MAX_PREFACE) throw new Failure('format');
        complete = writer.bytes <= limit;
        if (!complete) break;
      }
      if (!xmltv.valid) throw new Failure('format');
      await writer.write(builder.finish(), limits.rest);
      if (builder.programmes === 0) throw new Failure('empty');
      return { ...builder.index(), programmes: builder.programmes, complete };
    },
    job.now,
  );
}
