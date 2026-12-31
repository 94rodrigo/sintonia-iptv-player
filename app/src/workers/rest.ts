/** The connection must keep moving, or the server gives up. */
const MAX_REST_MS = 2000;
/** Work between two whole rests, for who never stops using the TV. */
const WORK_MS = 200;
/**
 * In all. An update that takes too long may find the TV off before its end,
 * and then the old list stays for another day.
 */
const MAX_TOTAL_MS = 5 * 60 * 1000;
/** Messages only get in when the worker stops for them. */
const LISTEN_EVERY_MS = 100;

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Lets the user go first. The TV has few and slow cores: an import that never
 * stops makes each key of the remote take longer.
 */
export class Rest {
  private until = 0;
  private total = 0;
  private listenedAt = performance.now();
  /** Until then it works, even if somebody is using the TV. */
  private worksUntil = 0;

  /** Somebody is using the TV, or will be for this long. */
  ask(ms: number): void {
    this.until = Math.max(this.until, performance.now() + ms);
  }

  /** Between two pieces of the work. */
  readonly take = async (): Promise<void> => {
    if (performance.now() - this.listenedAt >= LISTEN_EVERY_MS) {
      await pause(0);
      this.listenedAt = performance.now();
    }
    const started = performance.now();
    if (started < this.worksUntil) return;
    const end = started + Math.min(MAX_REST_MS, MAX_TOTAL_MS - this.total);
    for (;;) {
      const left = Math.min(this.until, end) - performance.now();
      if (left <= 0) break;
      await pause(left);
    }
    const now = performance.now();
    if (now === started) return;
    this.total += now - started;
    this.listenedAt = now;
    if (now >= end) this.worksUntil = now + WORK_MS;
  };
}
