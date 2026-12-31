import type { Items } from '../domain/catalog';
import type { FailureCode } from '../domain/failure';
import type { CatalogManifest, GuideManifest, Job, Progress } from './importCatalog';

/** What the app asks of an import worker. One request for each worker. */
export interface ImportRequest {
  task: 'catalog' | 'guide';
  database: string;
  job: Job;
}

/** Sent at any time: for this long, somebody else needs the processor. */
export interface RestRequest {
  task: 'rest';
  ms: number;
}

export type ImportReply =
  | { type: 'progress'; progress: Progress }
  | { type: 'done'; manifest: CatalogManifest | GuideManifest }
  | { type: 'failed'; code: FailureCode; status: number | null };

/** The first one opens a list, and each `ask` after it takes the place of the one before. */
export type SearchRequest =
  { task: 'search'; database: string; profile: string } | { task: 'ask'; query: string };

export type SearchKind = 'channels' | 'movies' | 'series';

/** An item, and its place in the whole list. */
export interface Hit<K extends SearchKind> {
  index: number;
  item: Items[K];
}

export type Found = {
  [K in SearchKind]: { type: 'found'; kind: K; total: number; hits: Hit<K>[] };
}[SearchKind] & { query: string; generation: number };

/** One `found` for each kind, as soon as it is ready, and then `end`. */
export type SearchReply =
  Found | { type: 'end'; query: string } | { type: 'failed'; code: FailureCode };
