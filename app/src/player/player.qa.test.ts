import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Player, type Status } from './player';
import type { Problem, Target } from './target';
import { fakeTarget, FakeVideo, type Behavior } from './testing';

/** Streams that the reserve holds open. */
const reserve = vi.hoisted(() => ({ alive: 0, most: 0 }));

vi.mock('mpegts.js', () => ({
  default: {
    LoggingControl: {},
    BaseLoader: vi.fn(),
    Events: { ERROR: 'error' },
    isSupported: () => true,
    createPlayer: ({ url }: { url: string }) => {
      let video: FakeVideo;
      return {
        on: () => undefined,
        attachMediaElement: (element: FakeVideo) => {
          video = element;
        },
        load: () => {
          reserve.alive += 1;
          reserve.most = Math.max(reserve.most, reserve.alive);
          video.src = `reserve:${url}`;
          video.load();
        },
        destroy: () => {
          reserve.alive -= 1;
        },
      };
    },
  },
}));

/** Notes what would keep two decoders or two connections busy. */
class StrictVideo extends FakeVideo {
  readonly faults: string[] = [];
  private freedAt = -Infinity;

  override get src() {
    return super.src;
  }
  override set src(url: string) {
    if (super.src !== '') this.faults.push(`opened ${url} over ${super.src}`);
    const rest = performance.now() - this.freedAt;
    if (rest < 500) this.faults.push(`opened ${url} ${rest} ms after the last one`);
    super.src = url;
  }
  override removeAttribute() {
    super.removeAttribute();
    this.freedAt = performance.now();
  }
}

let video: StrictVideo;
let player: Player;

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance'],
  });
  Object.assign(reserve, { alive: 0, most: 0 });
  video = new StrictVideo();
  player = new Player(video.asVideo());
});

afterEach(() => {
  player.stop();
  vi.useRealTimers();
});

const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const status = () => player.getState().status;
const later = <T>(ms: number, value: T) =>
  new Promise<T>((resolve) => setTimeout(() => resolve(value), ms));
const never = <T>() => new Promise<T>(() => undefined);
const urlOf = (id: string) => `http://tv.example.com/${id}`;

/** The same sequence for the same seed. */
function randomOf(seed: number) {
  let state = seed;
  const next = () => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) & 0x7fffffff;
    return state / 0x7fffffff;
  };
  return {
    below: (limit: number) => Math.floor(next() * limit),
    pick: <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)] as T,
  };
}

const PROBLEMS: readonly Problem[] = [
  'offline',
  'timeout',
  'unavailable',
  'credentials',
  'expired',
  'connections',
  'format',
  'service',
];
const BEHAVIORS: readonly Behavior[] = [{ picture: 100 }, { picture: 3000 }, 'refuses', 'hangs'];

describe('any order of events', () => {
  it.each(Array.from({ length: 60 }, (_, seed) => seed + 1))(
    'holds one stream at most, and none after the end (seed %i)',
    async (seed) => {
      const random = randomOf(seed);
      const targets = ['a', 'b', 'ts'].map((id): Target => {
        const hasReserve = id === 'ts';
        return {
          id,
          open: () => {
            const stream = { url: urlOf(id), hasReserve };
            const answer = random.below(10);
            if (answer === 0) return never();
            if (answer === 1) return Promise.reject(new TypeError('no'));
            return answer < 6 ? Promise.resolve(stream) : later(random.below(2000), stream);
          },
          diagnose: () =>
            random.below(12) === 0 ? never() : later(random.below(2500), random.pick(PROBLEMS)),
        };
      });
      video.behavior = () => random.pick(BEHAVIORS);
      let wanted: string | null = null;
      let hidden = false;
      const play = () => {
        const target = random.pick(targets);
        wanted = target.id;
        player.play(target);
      };
      const actions: readonly (() => void)[] = [
        play,
        play,
        play,
        () => {
          wanted = null;
          player.leave();
        },
        () => {
          // The next screen goes on, or changes the channel at once.
          player.leave();
          play();
        },
        () => player.retry(),
        () => player.retryIfFailed(),
        () => player.networkIsBack(),
        () => {
          hidden = true;
          player.suspend();
        },
        () => {
          hidden = false;
          player.resume();
        },
        () => {
          hidden = false;
          player.resume();
        },
        () => player.chooseAudio(random.below(3)),
        () => video.dispatchEvent(new Event(random.pick(['error', 'ended']))),
        () => {
          video.frozen = !video.frozen;
        },
        () => {
          wanted = null;
          player.stop();
        },
      ];
      for (let step = 0; step < 80; step += 1) {
        random.pick(actions)();
        await pass(random.pick([0, 1, 40, 300, 600, 2000, 13_000, 25_000]));
        const state = player.getState();
        expect(video.faults).toEqual([]);
        expect(state.target).toBe(wanted);
        if (wanted === null || hidden) {
          expect(state).toMatchObject({ status: 'idle', problem: null, audio: [] });
          expect(video.src).toBe('');
          expect(reserve.alive).toBe(0);
        } else {
          expect(state.status).not.toBe('idle');
          expect(state.problem !== null).toBe(state.status === 'failed');
          if (state.status === 'playing') {
            expect(video.src.replace('reserve:', '')).toBe(urlOf(wanted));
          }
          if (state.status === 'failed') expect(video.src).toBe('');
        }
      }
      player.stop();
      await pass(3000);
      const { length } = video.opened;
      expect(vi.getTimerCount()).toBe(0);
      await pass(120_000);
      expect(video.opened).toHaveLength(length);
      expect(reserve).toEqual({ alive: 0, most: expect.any(Number) as number });
      expect(reserve.most).toBeLessThan(2);
    },
  );
});

describe('hiding the app', () => {
  const cases: [string, number, Behavior, Problem][] = [
    ['before the stream has an address', 0, { picture: 100 }, 'unavailable'],
    ['while it opens', 60, 'hangs', 'unavailable'],
    ['with a picture', 1000, { picture: 100 }, 'unavailable'],
    ['while it looks for the cause', 400, 'refuses', 'unavailable'],
    ['between two tries', 1200, 'refuses', 'unavailable'],
    ['after the failure', 9000, 'refuses', 'unavailable'],
    ['without network', 9000, 'refuses', 'offline'],
  ];
  it.each(cases)('lets go of all of it %s, and opens once on the way back', async (...given) => {
    const [, ms, behavior, problem] = given;
    video.behavior = () => behavior;
    const target = fakeTarget('a');
    target.open = () => later(20, { url: urlOf('a'), hasReserve: false });
    target.diagnose = () => later(700, problem);
    player.play(target);
    await pass(ms);
    player.suspend();
    expect(video.src).toBe('');
    const { length } = video.opened;
    player.networkIsBack();
    await pass(60_000);
    expect(video.opened).toHaveLength(length);
    expect(player.getState()).toMatchObject({ status: 'idle', target: 'a', problem: null });
    video.behavior = () => ({ picture: 100 });
    player.resume();
    await pass(2000);
    expect(video.opened).toHaveLength(length + 1);
    expect(status()).toBe('playing');
  });
});

describe('answers of the target', () => {
  it('drops an address that arrives after the user changed the channel', async () => {
    const slow = fakeTarget('a');
    slow.open = () => later(5000, { url: urlOf('a'), hasReserve: false });
    player.play(slow);
    await pass(1500);
    player.play(fakeTarget('b'));
    await pass(20_000);
    expect(video.opened).toEqual([urlOf('b')]);
    expect(player.getState()).toMatchObject({ status: 'playing', target: 'b' });
  });

  it('drops a cause that arrives after the user changed the channel', async () => {
    const slow = fakeTarget('a');
    slow.diagnose = () => later(5000, 'expired');
    video.behavior = (url) => (url === urlOf('a') ? 'refuses' : { picture: 100 });
    player.play(slow);
    await pass(1500);
    player.play(fakeTarget('b'));
    await pass(20_000);
    expect(player.getState()).toMatchObject({ status: 'playing', target: 'b', problem: null });
  });

  it('does not wait for a target that never answers', async () => {
    const stuck = fakeTarget('a');
    stuck.open = () => never();
    player.play(stuck);
    await pass(60_000);
    expect(status()).toBe('tuning');
    player.play(fakeTarget('b'));
    await pass(1000);
    expect(status()).toBe('playing');
  });

  it('ends in a failure when the search for the cause breaks', async () => {
    const broken = fakeTarget('a');
    broken.diagnose = () => Promise.reject(new Error('broken'));
    video.behavior = () => 'refuses';
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    player.play(broken);
    await pass(60_000);
    process.off('unhandledRejection', unhandled);
    expect(status()).toBe('failed');
  });
});

describe('time', () => {
  it('gives up in the end when the picture freezes at every try', async () => {
    const seen: Status[] = [];
    player.subscribe(() => seen.push(status()));
    // One picture and then nothing, as with a server that is overloaded.
    player.play(fakeTarget('a'));
    for (let step = 0; step < 2400 && status() !== 'failed'; step += 1) {
      video.frozen = status() === 'playing' || status() === 'buffering';
      await pass(250);
    }
    expect(status()).toBe('failed');
    expect(video.opened.length).toBeLessThan(10);
    expect(new Set(seen)).toContain('reconnecting');
  });

  it('asks for a channel once when the network blinks many times', async () => {
    player.play(fakeTarget('a'));
    await pass(1000);
    for (let time = 0; time < 20; time += 1) player.networkIsBack();
    await pass(1000);
    expect(video.opened).toHaveLength(1);
  });

  it('plays for four hours without opening again nor piling up timers', async () => {
    player.play(fakeTarget('a'));
    await pass(1000);
    const timers = vi.getTimerCount();
    await pass(600_000);
    expect(vi.getTimerCount()).toBe(timers);
    expect(video.opened).toHaveLength(1);
  });
});
