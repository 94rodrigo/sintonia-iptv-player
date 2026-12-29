import { useEffect, useState } from 'react';
import type { Channel } from '../domain/catalog';
import type { Programme } from '../domain/guide';
import type { Guide } from './lists';
import { useLists, useListsState } from './ListsContext';

/** While the list slides fast, the channels on the way are not looked up. */
const WAIT_MS = 100;
/** A panel is only asked for a channel that the user stopped at. */
const ASK_MS = 600;
/** What a panel does not say now it may say later. */
const AGAIN_MS = 10 * 60 * 1000;

const NONE: readonly Programme[] = [];

/** What was read, so that a channel that comes back shows at once. */
const read = new WeakMap<Guide, Map<string, readonly Programme[]>>();
const MAX_READ = 200;

function remember(guide: Guide, id: string, found: readonly Programme[]): void {
  const known = read.get(guide) ?? new Map<string, readonly Programme[]>();
  read.set(guide, known);
  known.delete(id);
  known.set(id, found);
  const [oldest] = known.keys();
  if (known.size > MAX_READ && oldest !== undefined) known.delete(oldest);
}

/**
 * The programmes of a channel, empty while there is none. With `ask`, also
 * asks the panel for what is not in the guide.
 */
export function useProgrammes(channel: Channel | undefined, ask = false): readonly Programme[] {
  const lists = useLists();
  const guide = useListsState((state) => state.guide);
  const [loaded, setLoaded] = useState<{ id: string; found: readonly Programme[] } | null>(null);
  const known = channel && guide ? read.get(guide)?.get(channel.id) : undefined;

  useEffect(() => {
    if (!channel) return undefined;
    const { id } = channel;
    let isOver = false;
    const load = async (now: boolean) => {
      const found = await lists.programmes(channel, { ask: now });
      if (isOver) return;
      if (guide && !now) remember(guide, id, found);
      setLoaded({ id, found });
    };
    const timers = [setTimeout(() => void load(false), WAIT_MS)];
    if (ask) timers.push(setTimeout(() => void load(true), ASK_MS));
    const again = ask
      ? setInterval(() => {
          // Hidden, it would only keep the proxy open.
          if (!document.hidden) void load(true);
        }, AGAIN_MS)
      : undefined;
    return () => {
      isOver = true;
      timers.forEach(clearTimeout);
      clearInterval(again);
    };
  }, [lists, guide, channel, ask]);

  if (loaded && loaded.id === channel?.id) return loaded.found;
  return known ?? NONE;
}
