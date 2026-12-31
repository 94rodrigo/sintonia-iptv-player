import type { VideoElement } from './media';

/** Holding the arrow only moves the video when the user stops. */
const SETTLE_MS = 400;
/** The TV may stop at the closest whole picture, and not at the exact second. */
export const NEAR_SECONDS = 15;
/** What the user would call the beginning. */
const BEGINNING_SECONDS = 60;
/** Going to the very end would only close the video. */
const LAST_SECONDS = 3;
const TRIES = 2;

/** Where a film is, and where the user wants it to be. In seconds. */
export class Place {
  duration: number | null = null;
  isPaused = false;
  /** The TV did not get to where it was, so the film began again. */
  startedOver = false;
  /** How far the user was when the TV did not get there. Until then, it is worth more. */
  lostAt: number | null = null;
  private position: number;
  /** Null when the film is where it should be. */
  private wanted: number | null;
  private dueAt = 0;
  private isSent = false;
  /** The TV went to another place, or did not move. */
  private misses = 0;
  /** The stream stopped on the way. */
  private losses = 0;

  constructor(from: number) {
    this.position = from;
    this.wanted = from > 0 ? from : null;
  }

  /** What the user sees: where they asked to go counts at once. */
  get shown(): number {
    return this.wanted ?? this.position;
  }

  /** The user, or the app, asked for another point, and it is not there yet. */
  get isMoving(): boolean {
    return this.wanted !== null;
  }

  /** The TV is on the way, so the picture may stand still for longer. */
  get isGoing(): boolean {
    return this.wanted !== null && this.isSent;
  }

  private get last(): number {
    return this.duration === null ? Infinity : Math.max(0, this.duration - LAST_SECONDS);
  }

  /** Remembers the place that the user had, and that the film left without them. */
  private lose(at: number): void {
    const had = Math.min(this.wanted ?? 0, this.position);
    if (at < had) this.lostAt = Math.max(this.lostAt ?? 0, had);
  }

  seek(to: number, now: number): void {
    this.wanted = Math.max(0, Math.min(to, this.last));
    if (this.wanted === 0) this.lostAt = null;
    this.dueAt = now + SETTLE_MS;
    this.isSent = false;
    this.misses = 0;
    this.losses = 0;
    this.startedOver = false;
  }

  /**
   * The stream is about to be opened, and always begins at zero. It counts as
   * a loss when the one before stopped by itself, and not by the user.
   */
  reopen(isLoss: boolean): void {
    if (this.isGoing && isLoss) {
      this.losses += 1;
      if (this.losses >= TRIES) {
        this.lose(0);
        this.wanted = null;
        this.position = 0;
        this.startedOver = true;
      }
    }
    this.wanted = this.shown > 0 ? this.shown : null;
    this.isSent = false;
    this.dueAt = 0;
  }

  /** Sends the video to where it should be, if it is time. True when it did. */
  go(video: VideoElement, now: number): boolean {
    if (Number.isFinite(video.duration) && video.duration > 0) this.duration = video.duration;
    if (this.wanted === null || this.isSent || now < this.dueAt || video.readyState < 1) {
      return false;
    }
    // The film may be shorter than the user, or the last time, thought.
    this.wanted = Math.min(this.wanted, this.last);
    this.isSent = true;
    video.currentTime = this.wanted;
    return true;
  }

  /** The picture is moving at this point of the film. */
  note(position: number, now: number): void {
    if (this.wanted === null) this.position = position;
    if (this.wanted === null && position >= (this.lostAt ?? 0)) this.lostAt = null;
    if (!this.isGoing) return;
    const isThere = Math.abs(position - (this.wanted ?? 0)) <= NEAR_SECONDS;
    this.misses += isThere ? 0 : 1;
    if (!isThere && this.misses < TRIES) {
      this.isSent = false;
      this.dueAt = now;
      return;
    }
    if (!isThere) this.lose(position);
    this.startedOver = this.lostAt !== null && position <= BEGINNING_SECONDS;
    this.wanted = null;
    this.losses = 0;
    this.position = position;
  }

  isAtEnd(): boolean {
    return this.duration !== null && this.wanted === null && this.duration - this.position <= 1;
  }

  /** Whether the end of the stream is also the end of the film. */
  isOver(): boolean {
    return this.duration === null || this.duration - this.shown <= 2 * NEAR_SECONDS;
  }
}
