/** Why something does not play. Each one has its own message. */
export type Problem =
  | 'offline'
  | 'timeout'
  | 'unavailable'
  | 'credentials'
  | 'expired'
  | 'connections'
  | 'format'
  /** The service that sends the User-Agent did not answer. */
  | 'service';

export interface Stream {
  /** May carry the account: never log or show it. */
  url: string;
  /** Not HLS, so the reserve player may be able to open it. */
  hasReserve: boolean;
}

/** Something to play, without saying where it comes from. */
export interface Target {
  /** The same one goes on playing when the screen changes. */
  id: string;
  /** A film or episode, which has a beginning and an end. Otherwise, live TV. */
  recorded?: boolean;
  /** `again` after a failure: what was prepared before may no longer work. */
  open: (signal: AbortSignal, again: boolean) => Promise<Stream>;
  /** Looks for the cause of a failure, starting with the network. */
  diagnose: (stream: Stream | null, signal: AbortSignal) => Promise<Problem>;
}
