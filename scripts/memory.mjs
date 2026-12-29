import { existsSync, readFileSync } from 'node:fs';
import { freemem } from 'node:os';

/** Memory that programs can still take, in MB. On Linux, freemem() leaves out the cache. */
export function availableMemory() {
  const file = '/proc/meminfo';
  const line = existsSync(file) && /MemAvailable:\s+(\d+)/.exec(readFileSync(file, 'utf8'));
  return line ? Number(line[1]) / 1024 : freemem() / 1024 ** 2;
}
