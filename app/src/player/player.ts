import { toFailure, type FailureCode } from '../domain/failure';
import {
  attach,
  audioOf,
  canUseReserve,
  enableAudio,
  enableWords,
  release,
  wordsOf,
  type AudioTrack,
  type Engine,
  type VideoElement,
  type WordTrack,
} from './media';
import { NEAR_SECONDS, Place } from './place';
import type { Problem, Stream, Target } from './target';

export type Status =
  | 'idle'
  /** The first picture did not come yet. */
  | 'tuning'
  | 'playing'
  /** The picture stopped, and may go on by itself. */
  | 'buffering'
  /** It was playing, stopped, and is being opened again. */
  | 'reconnecting'
  /** By the user, in a film. */
  | 'paused'
  /** The film got to its end. */
  | 'ended'
  | 'failed';

export interface PlayerState {
  status: Status;
  /** What it is about, even while the app is hidden. */
  target: string | null;
  problem: Problem | null;
  audio: readonly AudioTrack[];
  /** Subtitles that came with the video. */
  words: readonly WordTrack[];
}

const TICK_MS = 250;
/** While the user waits for the first picture. */
const FIRST_TICK_MS = 100;
/** Until the first picture, from a server that sends nothing. */
const START_MS = 20_000;
/** The same, when the stream is on its way: this network may take that long. */
const SLOW_MS = 40_000;
/**
 * The clock of live TV jumps to the present long before the picture. Only the
 * seconds that go by after that count: this many, in steps no longer than that.
 */
const FIRST_SECONDS = 0.2;
const LONGEST_STEP = 1.5;
/** Without the picture moving. The Wi-Fi alone may stop for a second or two. */
const BUFFERING_MS = 1000;
const STALL_MS = 12_000;
/**
 * The same in a film, also on the way to another point of it. The TV stopped
 * for 11 s and went on by itself, and opening it again costs more than waiting.
 */
const FILM_STALL_MS = 30_000;
/** A film that stands still in its last second. */
const END_MS = 3000;
/** The TV tells nobody when the decoder is free. All that was tried there waited this long. */
const FREE_MS = 500;
/** Going fast through the channels only opens the last one. */
const SETTLE_MS = 300;
const HURRY_MS = 1000;
/** Playing for this long, a stream counts as good again. */
const STABLE_MS = 10_000;
/** Between one try and the next. After the last one, the user decides. */
const WAITS_MS = [1000, 2000, 4000, 8000, 15_000, 15_000];
const NETWORK_MS = 5000;
/** The search for the cause asks several servers, and the user is waiting. */
const DIAGNOSIS_MS = 15_000;
/** Streams that are known to need the reserve. */
const MAX_RESERVED = 200;

/** Trying again would not change these. */
const FINAL: readonly Problem[] = ['credentials', 'expired', 'format'];
/** The network may be what solves these. */
const OF_THE_NETWORK: readonly (Problem | null)[] = ['offline', 'timeout', 'unavailable'];

const PROBLEMS: Partial<Record<FailureCode, Problem>> = {
  offline: 'offline',
  timeout: 'timeout',
  service: 'service',
  credentials: 'credentials',
};

type Outcome =
  /** Never showed a picture. */
  | 'refused'
  | 'late'
  /** Showed one, and stopped. */
  | 'broken'
  /** Of a film. */
  | 'over';

interface Result {
  outcome: Outcome;
  /** The player read something of it. */
  hasSigns: boolean;
}

const NO_TRACKS = { audio: [], words: [] };
const IDLE: PlayerState = { status: 'idle', target: null, problem: null, ...NO_TRACKS };

type Tracks = readonly (AudioTrack | WordTrack)[];
const isSameTracks = (a: Tracks, b: Tracks): boolean =>
  a.length === b.length &&
  a.every((track, index) => {
    const other = b[index];
    return (
      track.enabled === other?.enabled &&
      track.language === other.language &&
      track.label === other.label
    );
  });

/**
 * Plays one stream at a time in the only media element of the app, and opens
 * it again by itself when it stops.
 */
export class Player {
  /** Null in live TV, which is always in the present. */
  private place: Place | null = null;
  private state: PlayerState = IDLE;
  private readonly listeners = new Set<() => void>();
  private target: Target | null = null;
  private running: AbortController | null = null;
  private detach: (() => void) | null = null;
  private leaving: ReturnType<typeof setTimeout> | undefined;
  /** Ends the wait of the moment. */
  private hurry: (() => void) | null = null;
  private suspended = false;
  private freeAt = 0;
  private startedAt = -Infinity;
  /** What only the reserve opened. The others start with the player of the TV. */
  private readonly reserved = new Set<string>();
  /** The audio that the user chose for this target. */
  private chosenAudio: number | null = null;
  /** Whether the choice was already repeated since the stream opened. */
  private isAudioSet = false;
  /** The same for the subtitles of the video. Undefined leaves it to the TV. */
  private chosenWords: number | null | undefined;
  /** How many there were when the choice was last repeated. They may come one by one. */
  private wordsSet = 0;

  constructor(private readonly video: VideoElement) {}

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  readonly getState = (): PlayerState => this.state;

  private set(part: Partial<PlayerState>): void {
    const next = { ...this.state, ...part };
    const isSame =
      next.status === this.state.status &&
      next.target === this.state.target &&
      next.problem === this.state.problem &&
      next.audio === this.state.audio &&
      next.words === this.state.words;
    if (isSame) return;
    this.state = next;
    this.listeners.forEach((listener) => listener());
  }

  /** Where a film is, in seconds. */
  readonly getTime = () => ({
    position: this.place?.shown ?? 0,
    duration: this.place?.duration ?? null,
    startedOver: this.place?.startedOver ?? false,
    /** How far the user was, while the film did not get there again. */
    lostAt: this.place?.lostAt ?? null,
  });

  /** Exact, for the subtitles: the place above is only noted from time to time. */
  readonly getMoment = (): number => {
    if (!this.place) return 0;
    // Back from the background, a paused film only opens when the user goes on.
    const isThere = !this.place.isMoving && this.video.readyState > 0;
    return isThere ? this.video.currentTime : this.place.shown;
  };

  /** A film or an episode, and not live TV. */
  get isRecorded(): boolean {
    return this.place !== null;
  }

  /** Goes to another point of a film. Several calls in a row count as one. */
  seek(position: number): void {
    this.place?.seek(position, performance.now());
  }

  pause(): void {
    if (!this.place || this.place.isPaused) return;
    this.place.isPaused = true;
    this.video.pause();
    if (!['idle', 'failed', 'ended'].includes(this.state.status)) this.set({ status: 'paused' });
  }

  unpause(): void {
    if (!this.place?.isPaused) return;
    this.place.isPaused = false;
    if (this.state.status === 'paused') {
      this.set({ status: this.video.readyState >= 2 ? 'playing' : 'buffering' });
    }
    if (this.detach) this.begin();
  }

  /**
   * Goes on with the same target, unless it failed. `from` is where a film
   * begins, in seconds. With `isSameFilm` it only has another address, and goes
   * on as it is.
   */
  play(target: Target, from = 0, isSameFilm = false): void {
    clearTimeout(this.leaving);
    const isSame = target.id === this.target?.id;
    this.target = target;
    const isOver = ['idle', 'failed', 'ended'].includes(this.state.status);
    if (isSame && (this.suspended || !isOver)) return;
    if (!isSame && !isSameFilm) {
      this.chosenAudio = null;
      this.chosenWords = undefined;
    }
    if (!isSameFilm || !this.place) this.place = target.recorded ? new Place(from) : null;
    if (this.suspended) this.set({ ...IDLE, target: target.id });
    else this.start(target);
  }

  retry(): void {
    if (this.target && !this.suspended) this.start(this.target);
  }

  retryIfFailed(): void {
    if (this.state.status === 'failed') this.retry();
  }

  /** Stops, unless the next screen goes on with the same target right away. */
  leave(): void {
    clearTimeout(this.leaving);
    this.leaving = setTimeout(() => this.stop(), 0);
  }

  /** Lets go of the decoder and of the connection with the provider. */
  stop(): void {
    clearTimeout(this.leaving);
    this.target = null;
    this.halt();
    this.place = null;
    this.set(IDLE);
  }

  /** The app left the front: another one may need the decoder. */
  suspend(): void {
    this.suspended = true;
    this.halt();
    this.set({ status: 'idle', problem: null, ...NO_TRACKS });
  }

  /** Back to the front: live TV goes on from the present, and a film from its place. */
  resume(): void {
    if (!this.suspended) return;
    this.suspended = false;
    if (this.target) this.start(this.target);
  }

  /** The network came back: no need to wait for the next try. */
  networkIsBack(): void {
    if (this.hurry) this.hurry();
    else if (this.state.status === 'failed' && OF_THE_NETWORK.includes(this.state.problem)) {
      this.retry();
    }
  }

  chooseAudio(index: number): void {
    this.chosenAudio = index;
    this.isAudioSet = true;
    enableAudio(this.video, index);
    this.readAudio();
  }

  private readAudio(): void {
    const audio = audioOf(this.video);
    // A stream that was opened again starts with its first audio.
    if (this.chosenAudio !== null && !this.isAudioSet && audio.length > this.chosenAudio) {
      this.isAudioSet = true;
      enableAudio(this.video, this.chosenAudio);
      return;
    }
    if (!isSameTracks(audio, this.state.audio)) this.set({ audio });
  }

  /** Null shows none of those that the video brings. */
  chooseWords(index: number | null): void {
    this.chosenWords = index;
    enableWords(this.video, index);
    this.wordsSet = wordsOf(this.video).length;
    this.readWords();
  }

  private readWords(): void {
    // They may arrive after the picture.
    const words = wordsOf(this.video);
    if (this.chosenWords !== undefined && words.length !== this.wordsSet) {
      this.wordsSet = words.length;
      enableWords(this.video, this.chosenWords);
      return;
    }
    if (!isSameTracks(words, this.state.words)) this.set({ words });
  }

  private readTracks(): void {
    this.readAudio();
    this.readWords();
  }

  private halt(): void {
    this.running?.abort();
    this.running = null;
    this.hurry = null;
    this.free();
  }

  private free(): void {
    if (!this.detach) return;
    this.detach();
    this.detach = null;
    release(this.video);
    this.freeAt = performance.now() + FREE_MS;
  }

  private start(target: Target): void {
    this.halt();
    const now = performance.now();
    const isHurried = now - this.startedAt < HURRY_MS;
    this.startedAt = now;
    const controller = new AbortController();
    this.running = controller;
    // It only opens again when the user goes on.
    const status = this.place?.isPaused ? 'paused' : 'tuning';
    this.set({ status, target: target.id, problem: null, ...NO_TRACKS });
    void this.run(target, controller.signal, isHurried ? SETTLE_MS : 0);
  }

  /** Resolves before the time when it is over, or when the network comes back. */
  private wait(ms: number, signal: AbortSignal, forNetwork = false): Promise<void> {
    return new Promise((resolve) => {
      const finish = () => {
        clearTimeout(timer);
        signal.removeEventListener('abort', finish);
        if (this.hurry === finish) this.hurry = null;
        resolve();
      };
      const timer = setTimeout(finish, ms);
      signal.addEventListener('abort', finish);
      if (forNetwork) this.hurry = finish;
    });
  }

  /** Looks for the cause, for as long as somebody would wait for it. */
  private async ask(target: Target, stream: Stream | null, signal: AbortSignal): Promise<Problem> {
    const search = new AbortController();
    const cancel = () => search.abort();
    signal.addEventListener('abort', cancel);
    const limit = this.wait(DIAGNOSIS_MS, search.signal).then((): Problem => 'timeout');
    try {
      return await Promise.race([target.diagnose(stream, search.signal), limit]);
    } catch {
      return 'unavailable';
    } finally {
      cancel();
      signal.removeEventListener('abort', cancel);
    }
  }

  private engineFor({ id }: Target, { hasReserve }: Stream): Engine {
    return hasReserve && this.reserved.has(id) ? 'reserve' : 'native';
  }

  private notePicture({ id }: Target, engine: Engine): void {
    this.reserved.delete(id);
    if (engine === 'native') return;
    this.reserved.add(id);
    const [oldest] = this.reserved;
    if (this.reserved.size > MAX_RESERVED && oldest !== undefined) this.reserved.delete(oldest);
  }

  private async run(target: Target, signal: AbortSignal, settle: number): Promise<void> {
    let seen = false;
    let isAgain = false;
    /** Since it last played, or since the beginning. */
    let failures = 0;
    /** Before the first picture. */
    let refusals = 0;
    let delays = 0;
    let engine: Engine | null = null;
    let hasTriedBoth = false;
    /** Some files say that they are longer than they are: they end twice there. */
    let cutAt: number | null = null;
    const { place } = this;
    /** The other player may open what this one did not. */
    const change = (stream: Stream): boolean => {
      if (hasTriedBoth || !engine || !stream.hasReserve) return false;
      hasTriedBoth = true;
      if (engine === 'native' && !canUseReserve()) return false;
      engine = engine === 'native' ? 'reserve' : 'native';
      return true;
    };
    if (settle > 0) await this.wait(settle, signal);
    for (;;) {
      const taken = this.freeAt - performance.now();
      if (taken > 0) await this.wait(taken, signal);
      // The TV may not load what does not play, and a pause is not a failure.
      while (place?.isPaused && !signal.aborted) {
        this.set({ status: 'paused', problem: null });
        await this.wait(TICK_MS, signal);
      }
      if (signal.aborted) return;
      this.set({ status: seen ? 'reconnecting' : 'tuning', problem: null });
      place?.reopen(isAgain);
      let stream: Stream | null = null;
      let known: Problem | null = null;
      let result: Result | null = null;
      try {
        stream = await target.open(signal, isAgain);
      } catch (error) {
        known = PROBLEMS[toFailure(error).code] ?? 'unavailable';
      }
      isAgain = true;
      if (signal.aborted) return;
      if (stream) {
        const used = (engine ??= this.engineFor(target, stream));
        result = await this.watch(stream, used, signal, {
          onPicture: () => {
            seen = true;
            this.notePicture(target, used);
          },
          onStable: () => {
            failures = 0;
          },
        });
        if (signal.aborted) return;
        this.free();
        if (result.outcome === 'over') {
          const at = place?.shown ?? 0;
          const isSame = cutAt !== null && Math.abs(at - cutAt) <= NEAR_SECONDS;
          if (isSame || place?.isOver()) {
            this.set({ status: 'ended', ...NO_TRACKS });
            return;
          }
          cutAt = at;
        }
        // The film may be fine, and only that point of it out of reach. After
        // some tries, it opens from the beginning.
        if (!seen && place?.isGoing) continue;
        // The search for the cause takes a while, and the picture is gone.
        if (seen) this.set({ status: 'reconnecting', ...NO_TRACKS });
        if (!seen && result.outcome === 'refused') {
          refusals += 1;
          // The provider may not have noticed yet that the last channel ended.
          if (refusals === 1) {
            await this.wait(WAITS_MS[0] ?? 0, signal, true);
            continue;
          }
          if (change(stream)) continue;
        }
      }
      failures += 1;
      // A short cut is the most common one: tries at once, without questions.
      if (!seen || failures > 1) {
        let problem = known ?? (await this.ask(target, stream, signal));
        if (signal.aborted) return;
        if (problem === 'offline') {
          this.set({ status: 'failed', problem, ...NO_TRACKS });
          await this.untilOnline(target, stream, signal);
          failures = 0;
          refusals = 0;
          delays = 0;
          if (!seen) {
            engine = null;
            hasTriedBoth = false;
          }
          continue;
        }
        if (stream && !seen && problem === 'format' && result?.outcome === 'late') {
          if (change(stream)) continue;
          // The video arrives, so what is wrong may be how long it takes.
          if (result.hasSigns) problem = 'timeout';
          else if (delays === 0 && !stream.hasReserve) {
            delays += 1;
            continue;
          }
        }
        // It played before, so the format is not what is wrong.
        if (seen && problem === 'format') problem = 'unavailable';
        // What never opened was already tried again. The service may be starting.
        const tries = seen ? WAITS_MS.length : stream ? 1 : 2;
        if (FINAL.includes(problem) || failures >= tries) {
          this.set({ status: 'failed', problem, ...NO_TRACKS });
          return;
        }
      }
      await this.wait(WAITS_MS[failures - 1] ?? 0, signal, true);
    }
  }

  private async untilOnline(target: Target, stream: Stream | null, signal: AbortSignal) {
    do {
      await this.wait(NETWORK_MS, signal, true);
    } while (!signal.aborted && (await this.ask(target, stream, signal)) === 'offline');
  }

  /** Resolves when the stream stops, or when it is clear that it will not start. */
  private watch(
    stream: Stream,
    engine: Engine,
    signal: AbortSignal,
    { onPicture, onStable }: { onPicture: () => void; onStable: () => void },
  ): Promise<Result> {
    const { video, place } = this;
    return new Promise((resolve) => {
      let opened = performance.now();
      let picture: number | null = null;
      let position: number | null = null;
      let played = 0;
      let hasSigns = false;
      let movedAt = opened;
      let timer: ReturnType<typeof setInterval> | undefined;
      const finish = (outcome: Outcome) => {
        clearInterval(timer);
        signal.removeEventListener('abort', onStop);
        video.removeEventListener('error', onStop);
        video.removeEventListener('ended', onEnd);
        resolve({ outcome, hasSigns });
      };
      const onStop = () => finish(picture === null ? 'refused' : 'broken');
      const onEnd = () => (place && picture !== null ? finish('over') : onStop());
      const showPicture = (now: number) => {
        picture = now;
        clearInterval(timer);
        timer = setInterval(tick, TICK_MS);
        onPicture();
      };
      // Waiting for events is not enough: they differ between players.
      const tick = () => {
        const now = performance.now();
        hasSigns = hasSigns || video.readyState > 0;
        if (place?.go(video, now)) {
          movedAt = now;
          played = 0;
          position = null;
          if (picture !== null && !place.isPaused) this.set({ status: 'buffering' });
          return;
        }
        const isReady = video.readyState >= 2 && !(place && video.seeking);
        if (place?.isPaused && isReady) {
          if (picture === null) showPicture(now);
          place.note(video.currentTime, now);
          movedAt = now;
          this.set({ status: 'paused' });
          this.readTracks();
          return;
        }
        // A refusal to play, or something else of the TV, may have paused it.
        const isHeld = isReady && video.paused;
        if (isReady && !isHeld && video.currentTime !== position) {
          const step = video.currentTime - (position ?? video.currentTime);
          played = step >= 0 && step <= LONGEST_STEP ? played + step : 0;
          position = video.currentTime;
          movedAt = now;
          if (picture === null || place?.isGoing) {
            if (played < FIRST_SECONDS) return;
            if (picture === null) showPicture(now);
          }
          place?.note(position, now);
          if (now - (picture ?? now) > STABLE_MS) onStable();
          this.set({ status: 'playing' });
          this.readTracks();
          return;
        }
        if (picture === null) {
          if (place?.isPaused) {
            opened = now;
            movedAt = now;
            return;
          }
          if (isHeld) this.begin();
          if (place?.isGoing && now - movedAt > FILM_STALL_MS) finish('late');
          else if (now - opened > (hasSigns ? SLOW_MS : START_MS)) finish('late');
          return;
        }
        const still = now - movedAt;
        // The TV may stop at the last picture without a word.
        if (place && !place.isPaused && place.isAtEnd() && still > END_MS) finish('over');
        else if (still > (place ? FILM_STALL_MS : STALL_MS)) finish('broken');
        else if (still > BUFFERING_MS) {
          this.set({ status: place?.isPaused ? 'paused' : 'buffering' });
          if (isHeld) this.begin();
        }
      };
      timer = setInterval(tick, FIRST_TICK_MS);
      signal.addEventListener('abort', onStop);
      video.addEventListener('error', onStop);
      video.addEventListener('ended', onEnd);
      this.isAudioSet = false;
      this.wordsSet = 0;
      try {
        this.detach = attach(video, engine, stream, onStop);
        if (!place?.isPaused) this.begin();
      } catch {
        this.detach ??= () => undefined;
        finish('refused');
      }
    });
  }

  private begin(): void {
    // What went wrong shows in the picture that does not move.
    this.video.play().catch(() => undefined);
  }
}
