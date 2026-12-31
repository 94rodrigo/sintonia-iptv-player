import { maskSecrets } from '../domain/secrets';
import { hashFile } from '../subtitles/fileHash';
import type { Wanted } from '../subtitles/provider';
import { cleanTitle } from '../subtitles/title';
import type { Subject, Titles } from './titles';

/** The search does not wait longer than this for what only makes it better. */
const LIMIT_MS = 6000;

/** What to look for, with all that the provider of the list tells of it. */
export async function wantedOf(
  titles: Titles,
  subject: Subject,
  signal: AbortSignal,
): Promise<Wanted> {
  const { kind, item, episode } = subject;
  const controller = new AbortController();
  const stop = () => controller.abort();
  const isOver = new Promise<null>((resolve) => {
    controller.signal.addEventListener('abort', () => resolve(null));
  });
  const timer = setTimeout(stop, LIMIT_MS);
  signal.addEventListener('abort', stop);
  if (signal.aborted) stop();
  const within = <T>(work: Promise<T>) => Promise.race([work.catch(() => null), isOver]);

  const details =
    kind === 'movies'
      ? titles.movieDetails(item)
      : titles.seriesPage(item).then((page) => page.details);
  const [known, hash] = await Promise.all([
    within(details),
    within(
      titles
        .spareAddress(subject, controller.signal)
        .then((address) => address && hashFile(address, controller.signal)),
    ),
  ]);
  clearTimeout(timer);
  signal.removeEventListener('abort', stop);
  // Some lists put an address in the place of the name, and it may have an account.
  const name = maskSecrets(item.name) === item.name ? item.name : '';
  return {
    ...cleanTitle(name, item.year ?? known?.year ?? null),
    tmdb: known?.tmdb ?? '',
    episode: episode && { season: episode.season, episode: episode.episode },
    hash: hash || null,
  };
}
