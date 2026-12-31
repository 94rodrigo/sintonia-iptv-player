import { vi } from 'vitest';
import type { VideoElement } from './media';
import type { Problem, Stream, Target } from './target';

/** What a server would do with each address. */
export type Behavior =
  /** Shows the picture after this many milliseconds. */
  { picture: number; duration?: number } | 'refuses' | 'hangs';

/** The clock of a new stream is seen before it jumps. */
const TICK_MS = 250;

/** A media element that plays by the clock of the test. */
export class FakeVideo extends EventTarget {
  behavior: (url: string) => Behavior = () => ({ picture: 100 });
  opened: string[] = [];
  released = 0;
  paused = true;
  readyState = 0;
  audioTracks: Record<number, { enabled: boolean; language: string; label: string }> & {
    length: number;
  } = { length: 0 };
  textTracks: { kind: string; mode: string; language: string; label: string }[] = [];
  /** The picture stands still, as when the network falls. */
  frozen = false;
  /** Where the clock begins. It jumps there as soon as the stream opens. */
  offset = 0;
  /** The clock of some players only changes from time to time, in seconds. */
  step = 0;
  /** `play()` is refused, as without a key of the user. */
  refusesToPlay = false;
  /** Of a film, in seconds. */
  duration = NaN;
  /** What the TV does when it is sent to another point. */
  onSeek: 'goes' | 'ignores' | 'hangs' = 'goes';
  /** How long before the asked point it stops, as with few whole pictures. */
  early = 0;
  seeks: number[] = [];
  seeking = false;
  private from = 0;
  private pausedAt: number | null = null;
  private address = '';
  private startsAt = Infinity;
  private loadedAt = 0;
  private stoppedAt: number | null = null;

  get src() {
    return this.address;
  }
  set src(url: string) {
    this.address = url;
    this.opened.push(url);
  }
  get firstChild() {
    return null;
  }
  get currentTime() {
    const now = performance.now();
    if (this.frozen) this.stoppedAt ??= now;
    else this.stoppedAt = null;
    const until = this.stoppedAt ?? this.pausedAt ?? now;
    const exact = Math.max(0, (until - this.startsAt) / 1000);
    const played = this.step > 0 ? Math.floor(exact / this.step) * this.step : exact;
    return this.readyState > 0 && now > this.loadedAt ? this.offset + this.from + played : 0;
  }
  set currentTime(position: number) {
    this.seeks.push(position);
    if (this.onSeek === 'ignores') return;
    const now = performance.now();
    this.from = Math.max(0, position - this.early);
    this.startsAt = this.onSeek === 'hangs' ? Infinity : now + 100;
    if (this.pausedAt !== null) this.pausedAt = this.startsAt;
    this.seeking = true;
    if (this.onSeek === 'goes') setTimeout(() => (this.seeking = false), 100);
  }
  /** The stream got to its end, wherever the clock is. */
  end() {
    this.dispatchEvent(new Event('ended'));
  }
  removeAttribute() {
    this.address = '';
    this.released += 1;
  }
  load() {
    this.readyState = 0;
    this.startsAt = Infinity;
    this.from = 0;
    this.seeking = false;
    this.pausedAt = null;
    if (this.address === '') return;
    const answer = this.behavior(this.address);
    const { address } = this;
    if (answer === 'refuses') {
      setTimeout(() => {
        if (this.address === address) this.dispatchEvent(new Event('error'));
      }, 50);
    } else if (answer !== 'hangs') {
      this.readyState = 4;
      this.loadedAt = performance.now() + TICK_MS;
      this.startsAt = performance.now() + answer.picture;
    }
  }
  play() {
    if (this.refusesToPlay) return Promise.reject(new DOMException('no', 'NotAllowedError'));
    if (this.pausedAt !== null) this.startsAt += Math.max(0, performance.now() - this.pausedAt);
    this.pausedAt = null;
    this.paused = false;
    return Promise.resolve();
  }
  pause() {
    this.paused = true;
    if (this.readyState > 0) this.pausedAt = performance.now();
  }
  asVideo(): VideoElement {
    return this as unknown as VideoElement;
  }
}

export interface FakeTarget extends Target {
  diagnoses: number;
  opens: boolean[];
}

export function fakeTarget(
  id: string,
  problem: Problem | (() => Problem) = 'unavailable',
  part: Partial<Stream> = {},
): FakeTarget {
  const target: FakeTarget = {
    id,
    diagnoses: 0,
    opens: [],
    open: (_signal, again) => {
      target.opens.push(again);
      return Promise.resolve({ url: `http://tv.example.com/${id}`, hasReserve: false, ...part });
    },
    diagnose: () => {
      target.diagnoses += 1;
      return Promise.resolve(typeof problem === 'function' ? problem() : problem);
    },
  };
  return target;
}

/**
 * Makes the media elements of jsdom play, which does nothing with them.
 * Returns the addresses that were opened.
 */
export function stubMedia(behavior: (url: string) => Behavior): string[] {
  const opened: string[] = [];
  /** When the picture starts, where in the video, and since when it is paused. */
  const clocks = new WeakMap<
    HTMLMediaElement,
    { start: number; from: number; held: number | null }
  >();
  const lengths = new WeakMap<HTMLMediaElement, number>();
  const { prototype } = HTMLMediaElement;
  vi.spyOn(prototype, 'load').mockImplementation(function (this: HTMLMediaElement) {
    clocks.delete(this);
    const url = this.getAttribute('src');
    if (!url) return;
    opened.push(url);
    const answer = behavior(url);
    if (answer === 'refuses') setTimeout(() => this.dispatchEvent(new Event('error')), 10);
    else if (answer !== 'hangs') {
      clocks.set(this, { start: performance.now() + answer.picture, from: 0, held: null });
      lengths.set(this, answer.duration ?? NaN);
    }
  });
  vi.spyOn(prototype, 'play').mockImplementation(function (this: HTMLMediaElement) {
    const clock = clocks.get(this);
    if (clock && clock.held !== null) {
      clock.start += performance.now() - clock.held;
      clock.held = null;
    }
    return Promise.resolve();
  });
  vi.spyOn(prototype, 'pause').mockImplementation(function (this: HTMLMediaElement) {
    const clock = clocks.get(this);
    if (clock) clock.held ??= performance.now();
  });
  vi.spyOn(prototype, 'paused', 'get').mockImplementation(function (this: HTMLMediaElement) {
    return (clocks.get(this)?.held ?? null) !== null;
  });
  vi.spyOn(prototype, 'readyState', 'get').mockImplementation(function (this: HTMLMediaElement) {
    return clocks.has(this) ? 4 : 0;
  });
  vi.spyOn(prototype, 'duration', 'get').mockImplementation(function (this: HTMLMediaElement) {
    return lengths.get(this) ?? NaN;
  });
  vi.spyOn(prototype, 'currentTime', 'get').mockImplementation(function (this: HTMLMediaElement) {
    const clock = clocks.get(this);
    if (!clock) return 0;
    return clock.from + Math.max(0, ((clock.held ?? performance.now()) - clock.start) / 1000);
  });
  vi.spyOn(prototype, 'currentTime', 'set').mockImplementation(function (
    this: HTMLMediaElement,
    position: number,
  ) {
    const clock = clocks.get(this);
    if (!clock) return;
    clock.from = position;
    clock.start = performance.now();
    if (clock.held !== null) clock.held = clock.start;
  });
  return opened;
}
