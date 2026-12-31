import { openDatabase } from '../data/database';
import { importCatalog, importGuide, type Progress } from '../data/importCatalog';
import type { ImportReply, ImportRequest } from '../data/protocol';
import { toFailure } from '../domain/failure';

const PROGRESS_MS = 200;

/** Runs one import and reports how it goes. */
export async function answer(
  { task, database: name, job }: ImportRequest,
  reply: (message: ImportReply) => void,
  rest?: () => Promise<void>,
): Promise<void> {
  let reportedAt = 0;
  let last: Progress | null = null;
  const onProgress = (progress: Progress) => {
    last = progress;
    const now = performance.now();
    if (reportedAt > 0 && now - reportedAt < PROGRESS_MS) return;
    reportedAt = now;
    reply({ type: 'progress', progress });
  };
  try {
    const database = await openDatabase(name);
    try {
      const run = task === 'catalog' ? importCatalog : importGuide;
      const manifest = await run(database, job, onProgress, rest ? { rest } : {});
      if (last) reply({ type: 'progress', progress: last });
      reply({ type: 'done', manifest });
    } finally {
      database.close();
    }
  } catch (error) {
    const { code, status } = toFailure(error);
    reply({ type: 'failed', code, status });
  }
}
