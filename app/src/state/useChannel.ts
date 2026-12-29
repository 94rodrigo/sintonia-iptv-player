import { useEffect, useRef, useState } from 'react';
import type { Channel } from '../domain/catalog';
import type { Place } from './lastChannel';
import type { Catalog } from './lists';

/** A place whose channel is no longer in the list. */
export type Spot = Place & { lost?: boolean };

interface Options {
  catalog: Catalog;
  category: string | null;
  spot: Spot;
  itemAt: (index: number) => Channel | undefined;
  /**
   * Another place for the same channel. It may come after the user has gone to
   * another one, which must win: only counts if the place is still `spot`.
   */
  onMove: (spot: Spot) => void;
  /** What the previous screen was showing. */
  first: Channel | null;
  /** Goes on with a channel that left the list, instead of its neighbour. */
  keepsLost?: boolean;
}

/**
 * The channel of a place, undefined until it is read. An update of the list
 * may move it: the user stays on the same channel, and not on the same number.
 */
export function useChannel(options: Options): Channel | undefined {
  const { catalog, category, spot, itemAt, onMove, first, keepsLost = false } = options;
  const { generation } = catalog.manifest;
  const [held, setHeld] = useState(first);
  const { id, index } = spot;
  const item = itemAt(index);
  const isCurrent = spot.generation === generation;
  const isHeld = id !== '' && held?.id === id;
  // The TV may have ended the app, and with it what was known of the channel.
  const isLost = isCurrent && isHeld && spot.lost === true;
  const isFound = isCurrent && spot.lost !== true && (!item || item.id === id);
  const isRight = id === '' || isLost || isFound;
  const own = isRight && !isLost ? item : undefined;

  const latest = useRef({ onMove, isHeld });
  useEffect(() => {
    latest.current = { onMove, isHeld };
  });

  if (own && own !== held) setHeld(own);

  useEffect(() => {
    if (isRight) return undefined;
    let isOver = false;
    const search = async () => {
      // What cannot be read shows its own message.
      const found = await catalog.find('channels', category, id, index).catch(() => null);
      if (isOver) return;
      const isKept = found === null && keepsLost && latest.current.isHeld;
      latest.current.onMove({
        index: found ?? index,
        id: found === null && !isKept ? '' : id,
        generation,
        ...(isKept && { lost: true }),
      });
    };
    void search();
    return () => {
      isOver = true;
    };
  }, [catalog, category, generation, id, index, isRight, keepsLost]);

  const ownId = own?.id;
  useEffect(() => {
    if (ownId !== undefined && id === '') latest.current.onMove({ id: ownId, index, generation });
  }, [ownId, id, index, generation]);

  return own ?? (isHeld && held ? held : undefined);
}
