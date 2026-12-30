import { CatalogReader } from '../data/catalogReader';
import { openDatabase, read } from '../data/database';
import type { CatalogManifest } from '../data/importCatalog';
import type { Found, SearchKind, SearchReply } from '../data/protocol';
import { Failure, toFailure } from '../domain/failure';
import { NameIndex, wordsOf } from '../domain/search';

const KINDS: readonly SearchKind[] = ['channels', 'movies', 'series'];
/** For each kind. Who wants more types more. */
const MAX_HITS = 20;

/** Lets the messages in: a newer question may be waiting. */
const breathe = () => new Promise((resolve) => setTimeout(resolve, 0));

/**
 * Looks for names in one list. They are read once, and stay in memory while
 * the search is open.
 */
export class Searching {
  private latest: string | null = null;
  private readonly reader: Promise<CatalogReader<CatalogManifest>>;
  private readonly indexes: Record<SearchKind, Promise<NameIndex>>;

  constructor(
    database: string,
    profile: string,
    private readonly reply: (message: SearchReply) => void,
  ) {
    this.reader = this.open(database, profile);
    // One after the other, so that the channels are ready first.
    const channels = this.index('channels', this.reader);
    const movies = this.index('movies', channels);
    this.indexes = { channels, movies, series: this.index('series', movies) };
    this.indexes.series.catch((error: unknown) => {
      reply({ type: 'failed', code: toFailure(error).code });
    });
  }

  private async open(name: string, profile: string): Promise<CatalogReader<CatalogManifest>> {
    const database = await openDatabase(name);
    const manifest = await read<CatalogManifest>(database, 'catalogs', profile);
    if (!manifest) throw new Failure('outdated');
    return new CatalogReader(database, manifest);
  }

  private async index(kind: SearchKind, before: Promise<unknown>): Promise<NameIndex> {
    await before;
    const index = new NameIndex();
    for await (const names of (await this.reader).names(kind)) index.add(names);
    return index;
  }

  async ask(query: string): Promise<void> {
    this.latest = query;
    const words = wordsOf(query);
    try {
      for (const kind of KINDS) {
        const index = await this.indexes[kind];
        await breathe();
        if (this.latest !== query) return;
        const { total, best } = index.find(words, MAX_HITS);
        const hits = await this.read(kind, best);
        if (this.latest !== query) return;
        this.reply({ type: 'found', kind, query, total, ...hits } as Found);
      }
      this.reply({ type: 'end', query });
    } catch (error) {
      this.reply({ type: 'failed', code: toFailure(error).code });
    }
  }

  private async read(kind: SearchKind, places: readonly number[]) {
    const reader = await this.reader;
    const items = await reader.pick(kind, places);
    const hits = places.map((index, position) => ({ index, item: items[position] }));
    return { hits, generation: reader.manifest.generation };
  }
}
