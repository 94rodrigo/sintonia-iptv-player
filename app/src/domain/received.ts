import { normalizeAddress } from './address';
import { emptyProfile, isSameList, type Profile } from './profile';

/** A list as the page on the computer sends it. The service checks the shape. */
export type ReceivedList = Pick<
  Profile,
  'type' | 'name' | 'address' | 'username' | 'password' | 'output' | 'guide' | 'userAgent'
> & {
  /** Bytes of the file, when the list is one. */
  size?: number;
};

/** The service refuses anything larger. */
export const MAX_FILE_BYTES = 400 * 1024 * 1024;

const TEXTS = ['name', 'address', 'username', 'password', 'guide', 'userAgent'] as const;

/** What arrived from the service, or null when it is not a list. */
export function readReceived(value: unknown): ReceivedList | null {
  if (typeof value !== 'object' || value === null) return null;
  const { type, output, size, ...rest } = value as Record<string, unknown>;
  if (type !== 'xtream' && type !== 'm3u' && type !== 'file') return null;
  if (TEXTS.some((name) => typeof rest[name] !== 'string')) return null;
  if (type === 'file' && typeof size !== 'number') return null;
  const texts = Object.fromEntries(TEXTS.map((name) => [name, rest[name]])) as Pick<
    ReceivedList,
    (typeof TEXTS)[number]
  >;
  return {
    ...texts,
    type,
    output: output === 'ts' ? 'ts' : 'hls',
    ...(type === 'file' && { size: size as number }),
  };
}

/** Whether both are the same list for the user, and one should replace the other. */
const isAgain = (saved: Profile, received: Profile): boolean =>
  // Files have no address: what tells them apart is the name.
  received.type === 'file'
    ? saved.type === 'file' && saved.name.toLowerCase() === received.name.toLowerCase()
    : isSameList(saved, received);

const NAME_LENGTH = 40;

/** "Minha lista 2", so that the user can tell one from the other. */
function freeName(name: string, saved: readonly Profile[]): string {
  const taken = new Set(saved.map((profile) => profile.name.toLowerCase()));
  let free = name;
  for (let number = 2; taken.has(free.toLowerCase()); number += 1) {
    free = `${name.slice(0, NAME_LENGTH - ` ${number}`.length)} ${number}`;
  }
  return free;
}

/**
 * The profile that a received list becomes, cleaned as in the form of the TV.
 * Takes the place of the same list, if there is one, instead of repeating it.
 */
export function profileOf(list: ReceivedList, saved: readonly Profile[], newId: string): Profile {
  const isXtream = list.type === 'xtream';
  const profile: Profile = {
    ...emptyProfile,
    type: list.type,
    output: list.output,
    id: newId,
    name: list.name.trim(),
    address: list.type === 'file' ? '' : normalizeAddress(list.address, list.type),
    username: isXtream ? list.username.trim() : '',
    password: isXtream ? list.password : '',
    guide: list.guide.trim(),
    userAgent: list.userAgent.trim(),
    // There is nowhere to ask for a file again.
    refresh: list.type === 'file' ? 'manual' : emptyProfile.refresh,
  };
  const same = saved.find((other) => isAgain(other, profile));
  // The name of a file is how it is known when it comes again.
  if (!same && profile.type === 'file') return profile;
  if (!same) return { ...profile, name: freeName(profile.name, saved) };
  return {
    ...profile,
    id: same.id,
    refresh: same.refresh,
    // The page cannot show what the TV has, so an empty field is not a change.
    guide: profile.guide || same.guide,
    userAgent: profile.userAgent || same.userAgent,
  };
}
