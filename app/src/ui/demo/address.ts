import type { Profile } from './DemoState';

/** Enough for the mockup. The real rules come with the providers, in Phase 3. */
export type Field = 'name' | 'address' | 'username' | 'password' | 'guide';

function parse(address: string): URL | null {
  if (!/^https?:\/\//i.test(address)) return null;
  try {
    return new URL(address);
  } catch {
    return null;
  }
}

/** The account inside a `get.php` address, or null. */
export function accountIn(address: string): Partial<Profile> | null {
  const url = parse(address.trim());
  if (!url || !/\/get\.php$/i.test(url.pathname)) return null;
  const username = url.searchParams.get('username');
  const password = url.searchParams.get('password');
  return username && password ? { type: 'xtream', address: url.origin, username, password } : null;
}

/** Drops spaces and the final slash, and adds the `http://` people leave out. */
export function normalizeAddress(address: string): string {
  const text = address.trim();
  const complete = /^[\w-]+(\.[\w-]+)+(:\d+)?(\/\S*)?$/.test(text) ? `http://${text}` : text;
  return complete.replace(/^(https?:\/\/[^/?#]+)\/$/i, '$1');
}

/** Translation keys of what is wrong, in the order of the form. */
export function problemsOf(profile: Profile): Partial<Record<Field, string>> {
  const problems: Partial<Record<Field, string>> = {};
  if (profile.name.trim() === '') problems.name = 'profile.required';
  if (profile.address.trim() === '') problems.address = 'profile.required';
  else if (!parse(profile.address.trim())) problems.address = 'profile.badAddress';
  else if (profile.type === 'xtream' && accountIn(profile.address)) {
    problems.address = 'profile.accountInAddress';
  }
  if (profile.type === 'xtream') {
    if (profile.username.trim() === '') problems.username = 'profile.required';
    if (profile.password === '') problems.password = 'profile.required';
  }
  if (profile.guide.trim() !== '' && !parse(profile.guide.trim())) {
    problems.guide = 'profile.badAddress';
  }
  return problems;
}
