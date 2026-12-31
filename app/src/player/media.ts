import mpegts from 'mpegts.js';
import { StreamLoader } from './loader';
import type { Stream } from './target';

interface AudioTrackList {
  length: number;
  [index: number]: { enabled: boolean; language: string; label: string } | undefined;
}

/** `audioTracks` exists on the TV, and not on the computer. */
export type VideoElement = HTMLVideoElement & { audioTracks?: AudioTrackList };

export interface AudioTrack {
  /** As the stream says it, such as `por`. May be empty. */
  language: string;
  label: string;
  enabled: boolean;
}

/** Words that the video itself brings. The TV only shows some of them to the app. */
export interface WordTrack {
  language: string;
  label: string;
  enabled: boolean;
}

/** The player of the TV, or mpegts.js for the streams that it refuses. */
export type Engine = 'native' | 'reserve';

// Its messages name the address, which may carry the account.
mpegts.LoggingControl.enableAll = false;

export const canUseReserve = (): boolean => mpegts.isSupported();

/** Loads the stream. The returned function lets go of what was created. */
export function attach(
  video: VideoElement,
  engine: Engine,
  { url }: Stream,
  onFatal: () => void,
): () => void {
  if (engine === 'native') {
    // With a declared type, the TV may refuse a file that it would play.
    video.src = url;
    video.load();
    return () => undefined;
  }
  const player = mpegts.createPlayer(
    { type: 'mpegts', isLive: true, url },
    {
      lazyLoad: false,
      // Hours of live TV must not stay in memory.
      autoCleanupSourceBuffer: true,
      autoCleanupMaxBackwardDuration: 30,
      autoCleanupMinBackwardDuration: 10,
      customLoader: StreamLoader,
    },
  );
  player.on(mpegts.Events.ERROR, onFatal);
  player.attachMediaElement(video);
  player.load();
  return () => player.destroy();
}

/** Frees the decoder. Pausing alone, or removing the element, is not enough. */
export function release(video: VideoElement): void {
  video.pause();
  while (video.firstChild) video.removeChild(video.firstChild);
  video.removeAttribute('src');
  video.load();
}

export function audioOf({ audioTracks }: VideoElement): AudioTrack[] {
  return Array.from({ length: audioTracks?.length ?? 0 }, (_, index) => {
    const track = audioTracks?.[index];
    return {
      language: track?.language ?? '',
      label: track?.label ?? '',
      enabled: track?.enabled ?? false,
    };
  });
}

const wordTracks = ({ textTracks }: VideoElement): TextTrack[] =>
  Array.from(textTracks).filter(({ kind }) => kind === 'subtitles' || kind === 'captions');

export const wordsOf = (video: VideoElement): WordTrack[] =>
  wordTracks(video).map(({ language, label, mode }) => ({
    language,
    label,
    enabled: mode === 'showing',
  }));

/** Drawn by the TV. Null shows none. */
export function enableWords(video: VideoElement, chosen: number | null): void {
  wordTracks(video).forEach((track, index) => {
    track.mode = index === chosen ? 'showing' : 'disabled';
  });
}

export function enableAudio({ audioTracks }: VideoElement, chosen: number): void {
  for (let index = 0; index < (audioTracks?.length ?? 0); index += 1) {
    const track = audioTracks?.[index];
    if (track) track.enabled = index === chosen;
  }
}
