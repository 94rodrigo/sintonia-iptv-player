import { useEffect } from 'react';
import { useLists, useListsState } from '../state/ListsContext';

import { onVisibility } from '../platform/lifecycle';
import { useScreen } from './PlayerContext';
import type { Session } from './session';

/** An update must not dispute the TV with the first screen. */
const REFRESH_AFTER_MS = 3000;
const LOOK_EVERY_MS = 10_000;
/** Without a key for this long, nobody is going through the lists. */
const QUIET_MS = 30_000;
/** A picture that plays for this long has what it needs. */
const STEADY_MS = 60_000;
/** Who never stops going through the lists also needs a new one. */
const MAX_BROWSING_MS = 15 * 60 * 1000;
/** The same, with a channel that never plays for long. */
const MAX_WAIT_MS = 2 * 60 * 60 * 1000;
/** From one key to the next, for who goes through a list. */
const USING_MS = 1500;
/** A mouse that moves would tell it all the time. */
const TELL_EVERY_MS = 300;
/** For a picture that stopped to fill up again. */
const FILLING_MS = 10_000;

/**
 * Keeps the list and the guide up to date. On the TV, an update makes the
 * screen stop for seconds, so it begins when nobody would see it: while a
 * channel plays, or after a while without a key.
 */
export function Updates({ session }: { session: Session }) {
  const lists = useLists();
  const screen = useScreen();
  const current = useListsState((state) => state.current);
  useEffect(() => () => screen.forget(), [screen, current]);
  useEffect(() => lists.waitFor(() => screen.isBusy()), [lists, screen]);

  useEffect(() => {
    const { player } = screen;
    let usedAt = performance.now();
    let toldAt = -Infinity;
    let playingSince: number | null = null;
    /** Apart, or a long film would count as time going through the lists. */
    const waited = { browsing: 0, watching: 0 };
    let lookedAt = performance.now();
    /** The network came back, and nobody tried again yet. */
    let isOnlineAgain = false;
    /** The app opened, or came back, and did not look at the list yet. */
    let pending: { returning: boolean } | null = null;

    const onUse = () => {
      usedAt = performance.now();
      if (usedAt - toldAt < TELL_EVERY_MS) return;
      toldAt = usedAt;
      lists.giveWay(USING_MS);
    };
    const events = ['keydown', 'mousemove', 'wheel'];
    for (const name of events) window.addEventListener(name, onUse, true);

    let before = player.getState();
    const stopPlayer = player.subscribe(() => {
      const state = player.getState();
      if (state.status === before.status && state.target === before.target) return;
      before = state;
      playingSince = state.status === 'playing' ? performance.now() : null;
      if (state.status === 'buffering' || state.status === 'reconnecting') {
        lists.giveWay(FILLING_MS);
      }
    });

    const isCalm = () => {
      const now = performance.now();
      const isBusy = screen.isBusy();
      const since = now - lookedAt;
      lookedAt = now;
      // A film ends, and live TV may stay on for the whole day.
      if (isBusy && player.isRecorded) return false;
      const { current: list, summaries } = lists.getState();
      // Without a list there is nothing to go through: the user waits for it.
      if (!isBusy && list !== null && !summaries[list]) return true;
      waited[isBusy ? 'watching' : 'browsing'] += since;
      if (!isBusy && waited.browsing >= MAX_BROWSING_MS) return true;
      if (waited.browsing + waited.watching >= MAX_WAIT_MS) return true;
      if (now - usedAt < QUIET_MS) return false;
      return !isBusy || (playingSince !== null && now - playingSince >= STEADY_MS);
    };
    const startWaiting = () => {
      waited.browsing = 0;
      waited.watching = 0;
      lookedAt = performance.now();
    };
    const work = () => {
      // The TV may end a hidden app in the middle of it.
      if (document.hidden || !isCalm()) return;
      startWaiting();
      // Another list on its way would make this one be forgotten.
      if (pending && lists.getState().importing === null) {
        lists.refresh(pending);
        pending = null;
      }
      lists.retry({ online: isOnlineAgain });
      isOnlineAgain = false;
      // After the list, if it is being updated.
      lists.refreshGuide();
    };
    const begin = (returning: boolean) =>
      setTimeout(() => {
        pending = { returning };
        work();
      }, REFRESH_AFTER_MS);
    let timer = begin(false);
    const stop = onVisibility((visible) => {
      clearTimeout(timer);
      lists.keepStreams(visible);
      if (visible) {
        usedAt = performance.now();
        startWaiting();
        // The network of the TV also takes a moment to come back.
        timer = begin(true);
      }
      // The TV may end the app from here on.
      else session.flush();
    });
    const looking = setInterval(work, LOOK_EVERY_MS);
    const onOnline = () => {
      isOnlineAgain = true;
      work();
    };
    window.addEventListener('online', onOnline);
    return () => {
      for (const name of events) window.removeEventListener(name, onUse, true);
      stopPlayer();
      clearTimeout(timer);
      clearInterval(looking);
      window.removeEventListener('online', onOnline);
      session.stop();
      stop();
    };
  }, [lists, screen, session]);
  return null;
}
