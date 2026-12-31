/** Files that may still be downloaded. */
export interface Quota {
  left: number;
  /** When the count starts over. */
  resetsAt: number;
}

/** The providers count by the day, in the time of Greenwich. */
export const nextMidnight = (now: number): number => new Date(now).setUTCHours(24, 0, 0, 0);

/** What was known of a day that ended says nothing of the next one. */
export const validQuota = (quota: Quota | null, now: number): Quota | null =>
  quota && quota.resetsAt > now ? quota : null;
