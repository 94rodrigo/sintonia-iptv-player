import { toFailure, type FailureCode } from '../domain/failure';
import {
  attach,
  audioOf,
  canUseReserve,
  enableAudio,
  release,
  type AudioTrack,
  type Engine,
  type VideoElement,
} from './media';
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
  | 'failed';

export interface PlayerState {
  status: Status;
  /** What it is about, even while the app is hidden. */
  target: string | null;
  problem: Problem | null;
  audio: readonly AudioTrack[];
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
/** Measured on the TV: before this, the decoder may still be taken. */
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
  | 'broken';

interface Result {
  outcome: Outcome;
  /** The player read something of it. */
  hasSigns: boolean;
}

const IDLE: PlayerState = { status: 'idle', target: null, problem: null, audio: [] };

const isSameAudio = (a: readonly AudioTrack[], b: readonly AudioTrack[]): boolean =>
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
      next.audio === this.state.audio;
    if (isSame) return;
    this.state = next;
    this.listeners.forEach((listener) => listener());
  }

  /** Goes on with the same target, unless it failed. */
  play(target: Target): void {
    clearTimeout(this.leaving);
    const isSame = target.id === this.target?.id;
    this.target = target;
    if (isSame && (this.suspended || !['idle', 'failed'].includes(this.state.status))) return;
    if (!isSame) this.chosenAudio = null;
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
    this.set(IDLE);
  }

  /** The app left the front: another one may need the decoder. */
  suspend(): void {
    this.suspended = true;
    this.halt();
    this.set({ status: 'idle', problem: null, audio: [] });
  }

  /** Back to the front: live TV goes on from the present. */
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
    if (!isSameAudio(audio, this.state.audio)) this.set({ audio });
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
    this.set({ status: 'tuning', target: target.id, problem: null, audio: [] });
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
      if (signal.aborted) return;
      this.set({ status: seen ? 'reconnecting' : 'tuning', problem: null });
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
        // The search for the cause takes a while, and the picture is gone.
        if (seen) this.set({ status: 'reconnecting', audio: [] });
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
          this.set({ status: 'failed', problem, audio: [] });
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
          this.set({ status: 'failed', problem, audio: [] });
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
    const { video } = this;
    return new Promise((resolve) => {
      const opened = performance.now();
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
        video.removeEventListener('ended', onStop);
        resolve({ outcome, hasSigns });
      };
      const onStop = () => finish(picture === null ? 'refused' : 'broken');
      // Waiting for events is not enough: they differ between players.
      const tick = () => {
        const now = performance.now();
        hasSigns = hasSigns || video.readyState > 0;
        // A refusal to play, or something else of the TV, may have paused it.
        const isHeld = video.readyState >= 2 && video.paused;
        if (video.readyState >= 2 && !isHeld && video.currentTime !== position) {
          const step = video.currentTime - (position ?? video.currentTime);
          played = step >= 0 && step <= LONGEST_STEP ? played + step : 0;
          position = video.currentTime;
          movedAt = now;
          if (picture === null) {
            if (played < FIRST_SECONDS) return;
            picture = now;
            clearInterval(timer);
            timer = setInterval(tick, TICK_MS);
            onPicture();
          }
          if (now - picture > STABLE_MS) onStable();
          this.set({ status: 'playing' });
          this.readAudio();
          return;
        }
        if (picture === null) {
          if (isHeld) this.begin();
          if (now - opened > (hasSigns ? SLOW_MS : START_MS)) finish('late');
          return;
        }
        const still = now - movedAt;
        if (still > STALL_MS) finish('broken');
        else if (still > BUFFERING_MS) {
          this.set({ status: 'buffering' });
          if (isHeld) this.begin();
        }
      };
      timer = setInterval(tick, FIRST_TICK_MS);
      signal.addEventListener('abort', onStop);
      video.addEventListener('error', onStop);
      video.addEventListener('ended', onStop);
      this.isAudioSet = false;
      try {
        this.detach = attach(video, engine, stream, onStop);
        this.begin();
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
