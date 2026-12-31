import { createContext, useContext, useSyncExternalStore } from 'react';
import type { Subtitles, SubtitlesState } from './subtitles';

const SubtitlesContext = createContext<Subtitles | null>(null);

export const SubtitlesProvider = SubtitlesContext.Provider;

export function useSubtitles(): Subtitles {
  const subtitles = useContext(SubtitlesContext);
  if (!subtitles) throw new Error('SubtitlesProvider is missing');
  return subtitles;
}

export function useSubtitlesState(): SubtitlesState {
  const { subscribe, getState } = useSubtitles();
  return useSyncExternalStore(subscribe, getState);
}
