import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';

export type ProfileType = 'xtream' | 'm3u';
export type LiveOutput = 'hls' | 'ts';
export const REFRESH = ['daily', 'opening', 'manual'] as const;
export type Refresh = (typeof REFRESH)[number];

export interface Profile {
  id: string;
  name: string;
  type: ProfileType;
  address: string;
  username: string;
  password: string;
  output: LiveOutput;
  guide: string;
  userAgent: string;
  refresh: Refresh;
}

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
  profiles: readonly Profile[];
  defaultProfile: string;
  setDefaultProfile: (id: string) => void;
  saveProfile: (profile: Profile) => void;
  removeProfile: (id: string) => void;
}

const DemoContext = createContext<DemoState | null>(null);

export const emptyProfile: Profile = {
  id: '',
  name: '',
  type: 'xtream',
  address: '',
  username: '',
  password: '',
  output: 'hls',
  guide: '',
  userAgent: '',
  refresh: 'daily',
};

const PROFILES: Profile[] = [
  {
    ...emptyProfile,
    id: 'sala',
    name: 'Sala',
    address: 'http://tv.example.com:8080',
    username: 'visitante',
    password: 'exemplo',
  },
  {
    ...emptyProfile,
    id: 'viagem',
    name: 'Viagem',
    type: 'm3u',
    address: 'https://lists.example.com/viagem.m3u',
  },
];

const FAVORITES = ['channel:0', 'channel:5', 'channel:9', 'channel:13', 'channel:21', 'movie:4'];
const LAST_CHANNEL = 9;
const PROGRESS: Record<WatchKey, number> = {
  'movie:7': 42,
  'series:3:102': 11,
  'movie:18': 71,
  'series:12:104': 25,
};

/** Lives only while the app is open: the mockup saves nothing. */
export function DemoProvider({ fresh, children }: { fresh: boolean; children: ReactNode }) {
  const [used, markUsed] = useState(!fresh);
  const [favorites, setFavorites] = useState<ReadonlySet<string>>(
    () => new Set(fresh ? [] : FAVORITES),
  );
  const [lastChannel, setLastChannel] = useState(fresh ? null : LAST_CHANNEL);
  const [progress, setAllProgress] = useState<Record<WatchKey, number>>(fresh ? {} : PROGRESS);
  const [subtitleLanguage, setSubtitleLanguage] = useState<SubtitleLanguage>('pt-BR');
  const [subtitleStyle, setSubtitleStyle] = useState<SubtitleStyle>({
    size: 'medium',
    color: 'white',
    background: 'shade',
  });
  const [profiles, setProfiles] = useState<readonly Profile[]>(PROFILES);
  const [defaultProfile, setDefaultProfile] = useState('sala');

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
      profiles,
      defaultProfile,
      setDefaultProfile,
      saveProfile: (profile) => {
        setProfiles((current) =>
          current.some(({ id }) => id === profile.id)
            ? current.map((other) => (other.id === profile.id ? profile : other))
            : [...current, profile],
        );
        if (profiles.length === 0) setDefaultProfile(profile.id);
      },
      removeProfile: (id) => {
        const left = profiles.filter((profile) => profile.id !== id);
        setProfiles(left);
        if (id === defaultProfile) setDefaultProfile(left[0]?.id ?? '');
      },
    }),
    [
      favorites,
      lastChannel,
      progress,
      setProgress,
      subtitleStyle,
      subtitleLanguage,
      used,
      profiles,
      defaultProfile,
    ],
  );
  return <DemoContext.Provider value={value}>{children}</DemoContext.Provider>;
}

export function useDemo(): DemoState {
  const value = useContext(DemoContext);
  if (!value) throw new Error('DemoProvider is missing');
  return value;
}
