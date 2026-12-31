import type { Quota } from './quota';

/** The languages of the app, which are also the ones of the subtitles. */
export const SUBTITLE_LANGUAGES = ['pt-BR', 'en'] as const;
export type SubtitleLanguage = (typeof SUBTITLE_LANGUAGES)[number];

/** What to look for. */
export interface Wanted {
  /** Without what the lists add to it, such as the quality. */
  title: string;
  year: number | null;
  /** Of the film or of the series. Empty when the list does not say. */
  tmdb: string;
  /** Null in a film. */
  episode: { season: number; episode: number } | null;
  /** Of the file, for the subtitles made for this same one. Null when it is not known. */
  hash: string | null;
}

export type ProviderId = 'opensubtitles' | 'subdl';
/** As they write it themselves, in any language. */
export const PROVIDER_NAMES: Record<ProviderId, string> = {
  opensubtitles: 'OpenSubtitles.com',
  subdl: 'SubDL',
};

export interface Hit {
  provider: ProviderId;
  /** What the provider needs to send the file. */
  id: string;
  language: SubtitleLanguage;
  /** The version of the video that it was made for. */
  release: string;
  downloads: number | null;
  /** Also describes the sounds. */
  forDeaf: boolean;
  /** Translated by a machine. */
  automatic: boolean;
  /** Made for this same file, so the time is right. */
  exact: boolean;
}

export type SubtitleProblem =
  | 'offline'
  | 'timeout'
  | 'unavailable'
  /** Too many requests in a short time. */
  | 'busy'
  /** The provider does not accept this app, or no longer does. */
  | 'refused'
  /** The account or the key of the user. */
  | 'credentials'
  /** The provider does not give this file to this account. */
  | 'denied'
  | 'quota'
  | 'format'
  /** The TV did not save, or did not erase. */
  | 'storage'
  | 'cancelled';

/** Carries only a code: addresses and answers may have an account in them. */
export class SubtitleFailure extends Error {
  override name = 'SubtitleFailure';
  constructor(
    readonly code: SubtitleProblem,
    /** Whose fault it is, when there may be more than one. */
    readonly provider: ProviderId | null = null,
  ) {
    super(code);
  }
}

export const problemOf = (error: unknown): SubtitleProblem =>
  error instanceof SubtitleFailure ? error.code : 'unavailable';

/** A place that has subtitles. Searching is free, and each file may count in a quota. */
export interface SubtitleProvider {
  readonly id: ProviderId;
  /** Best first. Empty when there is none. */
  search(wanted: Wanted, language: SubtitleLanguage, signal: AbortSignal): Promise<Hit[]>;
  /**
   * The text of the file. It cannot be cancelled: it counts in the quota as
   * soon as it is asked for, so it is worth keeping.
   */
  download(hit: Hit, wanted: Pick<Wanted, 'episode'>): Promise<string>;
  /** What is left for today, as the provider last said. Null when it did not say. */
  readonly quota: Quota | null;
}
