import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';

export interface SubtitleStyle {
  size: 'small' | 'medium' | 'large';
  color: 'white' | 'yellow';
  background: 'none' | 'shade' | 'solid';
}

export type SubtitleLanguage = 'pt-BR' | 'en';

/** `movie:12` or `series:3:205`, for films and episodes. */
export type WatchKey = string;

interface DemoState {
  favorites: ReadonlySet<string>;
  toggleFavorite: (key: string) => void;
  /** Null until the first channel is watched. */
  lastChannel: number | null;
  setLastChannel: (id: number) => void;
  /** Minutes already watched. */
  progress: Readonly<Record<WatchKey, number>>;
  setProgress: (key: WatchKey, minutes: number) => void;
  subtitleStyle: SubtitleStyle;
  setSubtitleStyle: (style: SubtitleStyle) => void;
  subtitleLanguage: SubtitleLanguage;
  setSubtitleLanguage: (language: SubtitleLanguage) => void;
  /** Whether the app was ever used, with history and favorites to show. */
  used: boolean;
  setUsed: (used: boolean) => void;
}

const DemoContext = createContext<DemoState | null>(null);

const FAVORITES = ['channel:0', 'channel:5', 'channel:9', 'channel:13', 'channel:21', 'movie:4'];
const LAST_CHANNEL = 9;
const PROGRESS: Record<WatchKey, number> = {
  'movie:7': 42,
  'series:3:102': 11,
  'movie:18': 71,
  'series:12:104': 25,
};

/** Lives only while the app is open: the mockup saves nothing. */
export function DemoProvider({ children }: { children: ReactNode }) {
  const [used, markUsed] = useState(true);
  const [favorites, setFavorites] = useState<ReadonlySet<string>>(() => new Set(FAVORITES));
  const [lastChannel, setLastChannel] = useState<number | null>(LAST_CHANNEL);
  const [progress, setAllProgress] = useState<Record<WatchKey, number>>(PROGRESS);
  const [subtitleLanguage, setSubtitleLanguage] = useState<SubtitleLanguage>('pt-BR');
  const [subtitleStyle, setSubtitleStyle] = useState<SubtitleStyle>({
    size: 'medium',
    color: 'white',
    background: 'shade',
  });

  // Never changes: the player saves on the way out, and a new function each
  // time would make every save cause another one.
  const setProgress = useCallback(
    (key: WatchKey, minutes: number) =>
      setAllProgress((current) => ({ ...current, [key]: minutes })),
    [],
  );

  const value = useMemo<DemoState>(
    () => ({
      favorites,
      toggleFavorite: (key) =>
        setFavorites((current) => {
          const next = new Set(current);
          if (!next.delete(key)) next.add(key);
          return next;
        }),
      lastChannel,
      setLastChannel,
      progress,
      setProgress,
      subtitleStyle,
      setSubtitleStyle,
      subtitleLanguage,
      setSubtitleLanguage,
      used,
      setUsed: (next) => {
        markUsed(next);
        setFavorites(new Set(next ? FAVORITES : []));
        setLastChannel(next ? LAST_CHANNEL : null);
        setAllProgress(next ? PROGRESS : {});
      },
    }),
    [favorites, lastChannel, progress, setProgress, subtitleStyle, subtitleLanguage, used],
  );
  return <DemoContext.Provider value={value}>{children}</DemoContext.Provider>;
}

export function useDemo(): DemoState {
  const value = useContext(DemoContext);
  if (!value) throw new Error('DemoProvider is missing');
  return value;
}
