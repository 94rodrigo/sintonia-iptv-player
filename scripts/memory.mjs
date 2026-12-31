import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { freemem } from 'node:os';

/** Memory that programs can still take, in MB. On Linux, freemem() leaves out the cache. */
export function availableMemory() {
  const file = '/proc/meminfo';
  const line = existsSync(file) && /MemAvailable:\s+(\d+)/.exec(readFileSync(file, 'utf8'));
  return line ? Number(line[1]) / 1024 : freemem() / 1024 ** 2;
}

/** Memory of the process that shows the page, in MB, with its workers and pictures. Linux only. */
export function pageMemory(browserPid) {
  const parents = new Map();
  const pages = [];
  for (const pid of readdirSync('/proc').filter((name) => /^\d+$/.test(name))) {
    try {
      const status = readFileSync(`/proc/${pid}/status`, 'utf8');
      const parent = Number(/^PPid:\s+(\d+)/m.exec(status)[1]);
      parents.set(Number(pid), parent);
      if (readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes('--type=renderer')) {
        pages.push({ pid: Number(pid), used: Number(/^VmRSS:\s+(\d+)/m.exec(status)?.[1] ?? 0) });
      }
    } catch {
      // It ended meanwhile.
    }
  }
  const isOwn = (pid) => {
    for (let up = pid; up > 1; up = parents.get(up) ?? 0) if (up === browserPid) return true;
    return false;
  };
  const used = pages.filter(({ pid }) => isOwn(pid)).map((one) => one.used);
  return Math.round(Math.max(0, ...used) / 1024);
}
