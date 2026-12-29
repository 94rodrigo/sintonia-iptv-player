/** A `file` came from the computer once, and has no address to ask again. */
export type ProfileType = 'xtream' | 'm3u' | 'file';
export type LiveOutput = 'hls' | 'ts';
export const REFRESH = ['daily', 'opening', 'manual'] as const;
export type Refresh = (typeof REFRESH)[number];

export interface Profile {
  id: string;
  name: string;
  type: ProfileType;
  /** Server, or the whole address of an M3U list, which may be a secret. */
  address: string;
  username: string;
  password: string;
  output: LiveOutput;
  /** XMLTV address, or empty for the one that the provider gives. */
  guide: string;
  /** Empty for the one of the TV. */
  userAgent: string;
  refresh: Refresh;
}

export const emptyProfile: Profile = {
  id: '',
  name: '',
  type: 'xtream',
  address: '',
  username: '',
  password: '',
  output: 'hls',
  guide: '',
  userAgent: '',
  refresh: 'daily',
};

const DAY_MS = 24 * 60 * 60 * 1000;

/** Whether the list should be downloaded again when the app opens. */
export function needsRefresh(refresh: Refresh, updatedAt: number | null, now: number): boolean {
  if (updatedAt === null || refresh === 'opening') return true;
  // A clock that went back would otherwise hold the update for a long time.
  return refresh === 'daily' && (now - updatedAt >= DAY_MS || updatedAt > now + DAY_MS);
}

const HOUR_MS = 60 * 60 * 1000;

/**
 * The same, for when the user comes back to the app that stayed open: going to
 * another app for a moment does not count as opening this one again.
 */
export const needsRefreshOnReturn = (
  refresh: Refresh,
  updatedAt: number | null,
  now: number,
): boolean =>
  needsRefresh(refresh, updatedAt, now) &&
  (refresh !== 'opening' || updatedAt === null || Math.abs(now - updatedAt) >= HOUR_MS);

/**
 * Whether what was downloaded for one is still of the other. A new password
 * does not change the list. In M3U the account is part of the address, and
 * the old addresses would not play with a new one.
 */
export const isSameList = (a: Profile, b: Profile): boolean =>
  (['type', 'address', 'username'] as const).every((field) => a[field] === b[field]);

/** Whether both take the list from the same place, with the same account. */
export const isSameSource = (a: Profile, b: Profile): boolean =>
  (['type', 'address', 'username', 'password'] as const).every((field) => a[field] === b[field]);
