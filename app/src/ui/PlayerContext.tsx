import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { readSetting, writeSetting } from '../data/settings';
import { onVisibility } from '../platform/lifecycle';
import { onNetworkBack } from '../platform/network';
import type { Player, PlayerState } from '../player/player';
import { Screen } from '../player/screen';

/** After this long with a picture, the stream is not what ends the app. */
const SAFE_MS = 5000;

const PlayerContext = createContext<Screen | null>(null);

/** The media element, with the channel that is in it. */
export function useScreen(): Screen {
  const screen = useContext(PlayerContext);
  if (!screen) throw new Error('PlayerProvider is missing');
  return screen;
}

export const usePlayer = (): Player => useScreen().player;

export function usePlayerState(): PlayerState {
  const { subscribe, getState } = usePlayer();
  return useSyncExternalStore(subscribe, getState);
}

/** Puts the picture behind the screens, which say where it goes. */
export function PlayerProvider({ children }: { children: ReactNode }) {
  const layer = useRef<HTMLDivElement>(null);
  const [screen] = useState(() => new Screen());

  useLayoutEffect(() => {
    if (layer.current) screen.appendTo(layer.current);
    return () => screen.remove();
  }, [screen]);

  useEffect(() => {
    const { player } = screen;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stopListening = player.subscribe(() => {
      const { status } = player.getState();
      clearTimeout(timer);
      if (status === 'tuning') {
        const isAgain = ['once', '2'].includes(readSetting('opening') ?? '');
        writeSetting('opening', isAgain ? '2' : '1');
      } else if (status === 'playing' || status === 'buffering') {
        timer = setTimeout(() => writeSetting('opening', null), SAFE_MS);
      } else writeSetting('opening', null);
    });
    if (document.hidden) player.suspend();
    const stopWatching = onVisibility((visible) => {
      if (visible) player.resume();
      else player.suspend();
    });
    // Closed in the usual way, so nothing went wrong.
    const onLeave = () => writeSetting('opening', null);
    window.addEventListener('pagehide', onLeave);
    const stopNetwork = onNetworkBack(() => player.networkIsBack());
    return () => {
      clearTimeout(timer);
      stopListening();
      stopWatching();
      stopNetwork();
      window.removeEventListener('pagehide', onLeave);
    };
  }, [screen]);

  return (
    <PlayerContext.Provider value={screen}>
      <div ref={layer} />
      {children}
    </PlayerContext.Provider>
  );
}

/** Where the picture appears. Nothing with a background may be over it. */
export function VideoSlot({ className, whole = false }: { className: string; whole?: boolean }) {
  const screen = useScreen();
  const slot = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!slot.current) return undefined;
    screen.place(slot.current.getBoundingClientRect(), whole);
    return () => screen.hide();
  }, [screen, whole]);
  return <div ref={slot} className={className} />;
}
