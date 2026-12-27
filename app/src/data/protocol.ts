import type { FailureCode } from '../domain/failure';
import type { CatalogManifest, GuideManifest, Job, Progress } from './importCatalog';

/** What the app asks of the import worker. One request for each worker. */
export interface ImportRequest {
  task: 'catalog' | 'guide';
  database: string;
  job: Job;
}

export type ImportReply =
  | { type: 'progress'; progress: Progress }
  | { type: 'done'; manifest: CatalogManifest | GuideManifest }
  | { type: 'failed'; code: FailureCode; status: number | null };
