import type { Profile, ProfileType } from './profile';
import { isSecretName } from './secrets';

export type Field = 'name' | 'address' | 'username' | 'password' | 'guide';

/** Files of an Xtream panel that people paste instead of the server address. */
const PANEL_FILE = /\/(get|player_api|panel_api|xmltv)\.php$/i;

/** Only `http` and `https` are accepted. */
export function parseAddress(address: string): URL | null {
  const text = address.trim();
  if (!/^https?:\/\//i.test(text)) return null;
  try {
    return new URL(text);
  } catch {
    return null;
  }
}

/** Server address that every Xtream call starts from, without a final slash. */
export function xtreamBase(address: string): string | null {
  const url = parseAddress(address);
  if (!url) return null;
  const path = url.pathname.replace(PANEL_FILE, '').replace(/\/+(c\/*)?$/i, '');
  return url.origin + path;
}

/** The account inside a `get.php` address, or null. */
export function accountIn(address: string): Partial<Profile> | null {
  const url = parseAddress(address);
  if (!url || !PANEL_FILE.test(url.pathname)) return null;
  const username = url.searchParams.get('username');
  const password = url.searchParams.get('password');
  const base = xtreamBase(address);
  return username && password && base
    ? { type: 'xtream', address: base, username, password }
    : null;
}

/**
 * Drops spaces and the final slash, and adds the `http://` people leave out.
 * An Xtream server also loses the files that are not part of its address,
 * unless they carry an account: that one is offered to the user instead.
 */
export function normalizeAddress(address: string, type: ProfileType = 'm3u'): string {
  const text = address.trim();
  const complete = /^[\w-]+(\.[\w-]+)+(:\d+)?(\/\S*)?$/.test(text) ? `http://${text}` : text;
  if (type === 'xtream' && !accountIn(complete)) {
    const url = parseAddress(complete);
    const base = xtreamBase(complete);
    if (url && base && (PANEL_FILE.test(url.pathname) || /\/c\/*$/i.test(url.pathname))) {
      return base;
    }
  }
  return complete.replace(/^(https?:\/\/[^/?#]+)\/$/i, '$1');
}

/** Whether the account travels without protection. */
export const isInsecure = (address: string): boolean => /^\s*http:\/\//i.test(address);

/** Translation keys of what is wrong, in the order of the form. */
export function problemsOf(profile: Profile): Partial<Record<Field, string>> {
  const problems: Partial<Record<Field, string>> = {};
  if (profile.name.trim() === '') problems.name = 'profile.required';
  if (profile.type === 'file') {
    // It has no address.
  } else if (profile.address.trim() === '') problems.address = 'profile.required';
  else if (!parseAddress(profile.address)) problems.address = 'profile.badAddress';
  else if (profile.type === 'xtream' && accountIn(profile.address)) {
    problems.address = 'profile.accountInAddress';
  }
  if (profile.type === 'xtream') {
    if (profile.username.trim() === '') problems.username = 'profile.required';
    if (profile.password === '') problems.password = 'profile.required';
  }
  if (profile.guide.trim() !== '' && !parseAddress(profile.guide)) {
    problems.guide = 'profile.badAddress';
  }
  return problems;
}

/** The account that some addresses carry, before the server or after it. */
function accountsOf(address: string): string[] {
  const url = parseAddress(address);
  if (!url) return [];
  const decode = (text: string) => {
    try {
      return decodeURIComponent(text);
    } catch {
      return text;
    }
  };
  const parameters = [...url.searchParams].filter(([name]) => isSecretName(name));
  // `/user/password/list.m3u`
  const [, user = '', password = ''] = /^\/([^/]+)\/([^/]+)\/[^/]+$/.exec(url.pathname) ?? [];
  return [url.username, url.password, user, password]
    .map(decode)
    .concat(parameters.map(([, value]) => value));
}

/** Only a server, with nothing after it nor before it. `ana:pass` is not one. */
const SERVER_ONLY = /^\s*(https?:\/\/)?(\[[\da-f:.]*\]|[^/?#@:\s]*)(:\d{0,5})?\/?\s*$/i;

/**
 * Whether the address may carry an account. Providers put it anywhere, under
 * any name, so only the address of a server is free of doubt.
 */
export const mayHaveAccount = (address: string): boolean => !SERVER_ONLY.test(address);

/**
 * What may be kept of a form that the TV closed in the middle: everything but
 * the password and the addresses that carry an account. Also says what was
 * left out, to be typed again.
 */
export function withoutAccount(profile: Profile): { profile: Profile; dropped: Field[] } {
  const dropped: Field[] = [];
  const kept = { ...profile };
  for (const field of ['password', 'address', 'guide'] as const) {
    const value = profile[field];
    if (value === '' || (field !== 'password' && !mayHaveAccount(value))) continue;
    kept[field] = '';
    dropped.push(field);
  }
  return { profile: kept, dropped };
}

/** Values of a profile that no log or screen may show. */
export function secretsOf({ username, password, address, guide }: Profile): string[] {
  const all = [username, password, ...accountsOf(address), ...accountsOf(guide)];
  return [...new Set(all)].filter((value) => value !== '');
}

/**
 * Whether the requests must go through the service: to send another
 * User-Agent, or because Chromium 68 repeats an account that comes before the
 * server to any other server that the answer redirects to.
 */
export const needsProxy = ({ userAgent, address, guide }: Profile): boolean =>
  userAgent.trim() !== '' || [address, guide].some((text) => parseAddress(text)?.username);

/**
 * Whether an address that a list names may lead into the home. Names can hide
 * it, so only the server of the list itself, or a list from home, has the right.
 */
export function mayReachHome(address: string, list: string): boolean {
  const hostOf = (text: string) => parseAddress(text)?.hostname.toLowerCase();
  return isLocal(list) || (hostOf(list) !== undefined && hostOf(address) === hostOf(list));
}

/** A device of the home, and not a server on the internet. */
export function isLocal(address: string): boolean {
  // `nas.local.`, with the dot of a complete name, is the same device.
  const host = parseAddress(address)?.hostname.toLowerCase().replace(/\.$/, '') ?? '';
  // The browser writes every form of an IPv4 address in this one.
  if (/^\d+(\.\d+){3}$/.test(host)) {
    return /^(127|10|0|192\.168|169\.254|172\.(1[6-9]|2\d|3[01]))\./.test(host);
  }
  return (
    /^\[(::1?|f[cd][\da-f]{2}:.*|fe80:.*|::ffff:.*)\]$/.test(host) ||
    /(^|\.)(localhost|local|lan|home|internal|home\.arpa)$/.test(host) ||
    /^[^.[\]]+$/.test(host)
  );
}
