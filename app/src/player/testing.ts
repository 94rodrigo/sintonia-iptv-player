import { vi } from 'vitest';
import type { VideoElement } from './media';
import type { Problem, Stream, Target } from './target';

/** What a server would do with each address. */
export type Behavior =
  /** Shows the picture after this many milliseconds. */
  { picture: number } | 'refuses' | 'hangs';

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
  /** The picture stands still, as when the network falls. */
  frozen = false;
  /** Where the clock begins. It jumps there as soon as the stream opens. */
  offset = 0;
  /** The clock of some players only changes from time to time, in seconds. */
  step = 0;
  /** `play()` is refused, as without a key of the user. */
  refusesToPlay = false;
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
    const until = this.stoppedAt ?? now;
    const exact = Math.max(0, (until - this.startsAt) / 1000);
    const played = this.step > 0 ? Math.floor(exact / this.step) * this.step : exact;
    return this.readyState > 0 && now > this.loadedAt ? this.offset + played : 0;
  }
  removeAttribute() {
    this.address = '';
    this.released += 1;
  }
  load() {
    this.readyState = 0;
    this.startsAt = Infinity;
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
    this.paused = false;
    return Promise.resolve();
  }
  pause() {
    this.paused = true;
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
  const starts = new WeakMap<HTMLMediaElement, number>();
  const { prototype } = HTMLMediaElement;
  const isReady = (element: HTMLMediaElement) => (starts.get(element) ?? Infinity) < Infinity;
  vi.spyOn(prototype, 'load').mockImplementation(function (this: HTMLMediaElement) {
    starts.delete(this);
    const url = this.getAttribute('src');
    if (!url) return;
    opened.push(url);
    const answer = behavior(url);
    if (answer === 'refuses') setTimeout(() => this.dispatchEvent(new Event('error')), 10);
    else if (answer !== 'hangs') starts.set(this, performance.now() + answer.picture);
  });
  vi.spyOn(prototype, 'play').mockResolvedValue(undefined);
  vi.spyOn(prototype, 'pause').mockReturnValue(undefined);
  vi.spyOn(prototype, 'paused', 'get').mockReturnValue(false);
  vi.spyOn(prototype, 'readyState', 'get').mockImplementation(function (this: HTMLMediaElement) {
    return isReady(this) ? 4 : 0;
  });
  vi.spyOn(prototype, 'currentTime', 'get').mockImplementation(function (this: HTMLMediaElement) {
    return Math.max(0, (performance.now() - (starts.get(this) ?? Infinity)) / 1000);
  });
  return opened;
}
