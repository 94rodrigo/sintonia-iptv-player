import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  problemOf,
  SubtitleFailure,
  type Hit,
  type ProviderId,
  type SubtitleProblem,
} from '../subtitles/provider';
import { keyOf } from '../subtitles/store';
import { useLists } from './ListsContext';
import type { Title, Track } from './subtitles';
import { useSubtitles } from './SubtitlesContext';
import type { Subject } from './titles';
import { wantedOf } from './wanted';

interface Found {
  status: 'found';
  hits: readonly Hit[];
  /** What is not here because its provider failed. */
  missing: readonly SubtitleFailure[];
}

export type Search =
  | { status: 'idle' }
  /** `isAgain` when the user asked for it. `before`: what is still good meanwhile. */
  | { status: 'searching'; isAgain: boolean; before: Found | null }
  | Found
  | { status: 'failed'; problem: SubtitleProblem; provider: ProviderId };

const IDLE: Search = { status: 'idle' };

/** The subtitle of what is playing, and the search for another one. */
export interface TitleSubtitles {
  track: Track | null;
  /** The last one that was in use, even if it is off now. */
  last: Track | null;
  search: Search;
  /** On its way, by `keyOf`. */
  pending: string | null;
  /** Why the last one that was chosen did not come. */
  problem: { key: string; code: SubtitleProblem } | null;
  find: (isAgain?: boolean) => void;
  choose: (hit: Hit) => void;
  adjust: (delay: number) => void;
  turnOff: () => void;
}

/** A list may change its server and go on with the same numbers, for other films. */
const titleOf = ({ list, kind, item, episode }: Subject): Title => ({
  list,
  key: JSON.stringify([
    list,
    kind,
    item.id,
    item.name,
    episode && [episode.id, episode.season, episode.episode],
  ]),
});

export function useTrack(subject: Subject): TitleSubtitles {
  const subtitles = useSubtitles();
  const { titles } = useLists();
  const { key, list } = titleOf(subject);
  const title = useMemo(() => ({ key, list }), [key, list]);
  const [last, setLast] = useState<Track | null>(null);
  const [isOff, setOff] = useState(true);
  const [search, setSearch] = useState<Search>(IDLE);
  const [pending, setPending] = useState<string | null>(null);
  const [problem, setProblem] = useState<TitleSubtitles['problem']>(null);
  const track = isOff ? null : last;
  const latest = useRef(subject);
  useEffect(() => {
    latest.current = subject;
  });
  /** The user already decided, so what was chosen another day comes too late. */
  const hasDecided = useRef(false);
  const searching = useRef<AbortController | null>(null);
  const downloading = useRef<AbortController | null>(null);

  useEffect(() => {
    let isOver = false;
    hasDecided.current = false;
    void subtitles.restore(title).then((found) => {
      if (isOver || hasDecided.current || !found) return;
      setLast(found.track);
      setOff(found.isOff);
    });
    return () => {
      isOver = true;
      searching.current?.abort();
      downloading.current?.abort();
    };
  }, [subtitles, title]);

  const find = useCallback(
    (isAgain = false) => {
      searching.current?.abort();
      const controller = new AbortController();
      const { signal } = controller;
      searching.current = controller;
      setSearch((now) => ({
        status: 'searching',
        isAgain,
        before: now.status === 'found' ? now : now.status === 'searching' ? now.before : null,
      }));
      const work = async () => {
        const wanted = await wantedOf(titles, latest.current, signal);
        let missing: readonly SubtitleFailure[] = [];
        const hits = await subtitles.search(wanted, signal, (failures) => {
          missing = failures;
        });
        if (!signal.aborted) setSearch({ status: 'found', hits, missing });
      };
      work().catch((error: unknown) => {
        if (signal.aborted) return;
        const provider = (error instanceof SubtitleFailure && error.provider) || 'opensubtitles';
        const code = problemOf(error);
        setSearch((now) =>
          now.status === 'searching' && now.before && now.before.hits.length > 0
            ? { ...now.before, missing: [new SubtitleFailure(code, provider)] }
            : { status: 'failed', problem: code, provider },
        );
      });
    },
    [subtitles, titles],
  );

  /** The last decision wins over what is still on its way. */
  const decide = () => {
    hasDecided.current = true;
    downloading.current?.abort();
    setPending(null);
    setProblem(null);
  };

  const choose = (hit: Hit) => {
    const chosen = keyOf(hit);
    if (pending === chosen) return;
    decide();
    // With the timing that it had.
    if (last && keyOf(last.hit) === chosen) {
      subtitles.remember(title, last);
      setOff(false);
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    downloading.current = controller;
    setPending(chosen);
    subtitles.choose(title, hit, { episode: subject.episode }, signal).then(
      (next) => {
        if (signal.aborted) return;
        setPending(null);
        setLast(next);
        setOff(false);
      },
      (error: unknown) => {
        if (signal.aborted) return;
        setPending(null);
        setProblem({ key: chosen, code: problemOf(error) });
      },
    );
  };

  const adjust = (delay: number) => {
    if (track) setLast(subtitles.adjust(title, track, delay));
  };

  const turnOff = () => {
    decide();
    setOff(true);
    if (last) subtitles.remember(title, last, true);
  };

  return { track, last, search, pending, problem, find, choose, adjust, turnOff };
}
