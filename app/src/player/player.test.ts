import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Failure } from '../domain/failure';
import type { Problem } from './target';
import { Player, type Status } from './player';
import { fakeTarget, FakeVideo } from './testing';

const reserve = vi.hoisted(() => ({
  supported: true,
  created: [] as string[],
  destroyed: 0,
  logging: { enableAll: true },
  fail: null as (() => void) | null,
  /** Whether the reserve shows a picture. */
  works: true,
}));

vi.mock('mpegts.js', () => ({
  default: {
    LoggingControl: reserve.logging,
    BaseLoader: vi.fn(),
    Events: { ERROR: 'error' },
    isSupported: () => reserve.supported,
    createPlayer: ({ url }: { url: string }) => {
      reserve.created.push(url);
      let video: FakeVideo;
      return {
        on: (_event: string, handler: () => void) => {
          reserve.fail = handler;
        },
        attachMediaElement: (element: FakeVideo) => {
          video = element;
        },
        load: () => {
          if (reserve.works) {
            const { behavior } = video;
            video.behavior = () => ({ picture: 100 });
            video.src = `reserve:${url}`;
            video.load();
            video.behavior = behavior;
          } else setTimeout(() => reserve.fail?.(), 20);
        },
        destroy: () => {
          reserve.destroyed += 1;
        },
      };
    },
  },
}));

let video: FakeVideo;
let player: Player;
let seen: Status[];

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance'],
  });
  Object.assign(reserve, { supported: true, created: [], destroyed: 0, works: true });
  video = new FakeVideo();
  player = new Player(video.asVideo());
  seen = [];
  player.subscribe(() => {
    const { status } = player.getState();
    if (seen[seen.length - 1] !== status) seen.push(status);
  });
});

afterEach(() => {
  player.stop();
  vi.useRealTimers();
});

const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const status = () => player.getState().status;

it('keeps the reserve player from writing addresses in the log', () => {
  expect(reserve.logging.enableAll).toBe(false);
});

it('opens a stream, plays it and lets go of it', async () => {
  player.play(fakeTarget('a'));
  expect(player.getState()).toMatchObject({ status: 'tuning', target: 'a' });
  await pass(1000);
  expect(status()).toBe('playing');
  player.stop();
  expect(player.getState()).toMatchObject({ status: 'idle', target: null });
  expect(video.src).toBe('');
  expect(video.released).toBe(1);
});

it('goes on with the same target on the next screen, and only then', async () => {
  const a = fakeTarget('a');
  player.play(a);
  await pass(1000);
  player.leave();
  player.play({ ...a });
  await pass(5000);
  expect(video.opened).toHaveLength(1);
  player.leave();
  await pass(0);
  expect(status()).toBe('idle');
});

it('waits for the decoder to be free before the next stream', async () => {
  player.play(fakeTarget('a'));
  await pass(2000);
  player.play(fakeTarget('b'));
  await pass(450);
  expect(video.opened).toHaveLength(1);
  await pass(100);
  expect(video.opened).toHaveLength(2);
});

it('opens only the last channel of a hurried search', async () => {
  for (const id of 'abcdefgh') {
    player.play(fakeTarget(id));
    await pass(100);
  }
  await pass(1000);
  expect(video.opened).toEqual(['http://tv.example.com/a', 'http://tv.example.com/h']);
});

it('says that it waits, and goes on by itself after a short cut', async () => {
  player.play(fakeTarget('a'));
  await pass(1000);
  video.frozen = true;
  await pass(2000);
  expect(status()).toBe('buffering');
  video.frozen = false;
  await pass(500);
  expect(status()).toBe('playing');
  expect(video.opened).toHaveLength(1);
});

it('plays again what something else of the TV paused', async () => {
  player.play(fakeTarget('a'));
  await pass(1000);
  video.pause();
  video.frozen = true;
  await pass(2000);
  expect(video.paused).toBe(false);
});

it('opens again a stream that stopped, waiting longer each time', async () => {
  const target = fakeTarget('a');
  player.play(target);
  await pass(12_000);
  video.behavior = () => 'refuses';
  video.dispatchEvent(new Event('ended'));
  const starts: number[] = [];
  const began = performance.now();
  let before = video.opened.length;
  for (let step = 0; step < 700; step += 1) {
    await pass(100);
    if (video.opened.length > before) starts.push(Math.round((performance.now() - began) / 1000));
    before = video.opened.length;
  }
  expect(starts).toEqual([1, 3, 7, 15, 30]);
  expect(player.getState()).toMatchObject({ status: 'failed', problem: 'unavailable' });
  expect(seen).toEqual(['tuning', 'playing', 'reconnecting', 'failed']);
  // The first try asks nothing, and every other may have another way in.
  expect(target.opens).toEqual([false, true, true, true, true, true]);
  expect(target.diagnoses).toBe(5);
});

it('counts the failures from zero after playing for a while', async () => {
  player.play(fakeTarget('a'));
  for (let cut = 0; cut < 10; cut += 1) {
    await pass(13_000);
    expect(status()).toBe('playing');
    video.dispatchEvent(new Event('ended'));
  }
  await pass(5000);
  expect(status()).toBe('playing');
});

it('gives up a stream that keeps falling right after it starts', async () => {
  player.play(fakeTarget('a'));
  for (let cut = 0; cut < 6; cut += 1) {
    for (let step = 0; step < 200 && status() !== 'playing'; step += 1) await pass(250);
    expect(status()).toBe('playing');
    video.dispatchEvent(new Event('ended'));
    await pass(0);
  }
  expect(status()).toBe('failed');
});

it('takes a picture that never moves again for a cut', async () => {
  player.play(fakeTarget('a'));
  await pass(1000);
  video.frozen = true;
  await pass(13_000);
  expect(status()).toBe('reconnecting');
  video.frozen = false;
  await pass(3000);
  expect(status()).toBe('playing');
});

it.each(['credentials', 'expired', 'format'] as Problem[])(
  'does not insist when the problem is %s',
  async (problem) => {
    video.behavior = () => 'refuses';
    player.play(fakeTarget('a', problem));
    await pass(2000);
    expect(player.getState()).toMatchObject({ status: 'failed', problem });
    await pass(60_000);
    // The second one, without questions, is for a refusal of the moment.
    expect(video.opened).toHaveLength(2);
  },
);

it('tries a channel off the air twice before saying so', async () => {
  video.behavior = () => 'refuses';
  player.play(fakeTarget('a'));
  await pass(1000);
  expect(status()).toBe('tuning');
  await pass(2000);
  expect(player.getState()).toMatchObject({ status: 'failed', problem: 'unavailable' });
  expect(video.opened).toHaveLength(2);
});

it('gives up a server that does not send a picture in 20 seconds', async () => {
  video.behavior = () => 'hangs';
  player.play(fakeTarget('a', 'timeout'));
  await pass(19_000);
  expect(status()).toBe('tuning');
  await pass(2000);
  expect(player.getState()).toMatchObject({ status: 'failed', problem: 'timeout' });
});

it('does not blame the format of what was already playing', async () => {
  player.play(fakeTarget('a', 'format'));
  await pass(1000);
  video.behavior = () => 'refuses';
  video.dispatchEvent(new Event('error'));
  await pass(60_000);
  expect(player.getState()).toMatchObject({ status: 'failed', problem: 'unavailable' });
});

it('plays by itself when the network comes back, however long it takes', async () => {
  let problem: Problem = 'offline';
  player.play(fakeTarget('a', () => problem));
  await pass(1000);
  video.behavior = () => 'refuses';
  video.dispatchEvent(new Event('error'));
  await pass(3000);
  expect(player.getState()).toMatchObject({ status: 'failed', problem: 'offline' });
  await pass(3_600_000);
  expect(status()).toBe('failed');
  problem = 'unavailable';
  video.behavior = () => ({ picture: 100 });
  player.networkIsBack();
  await pass(1000);
  expect(status()).toBe('playing');
});

it('tries a failed channel again when the TV says that the network is back', async () => {
  video.behavior = () => 'refuses';
  player.play(fakeTarget('a', 'timeout'));
  await pass(5000);
  expect(status()).toBe('failed');
  video.behavior = () => ({ picture: 100 });
  player.networkIsBack();
  await pass(1500);
  expect(status()).toBe('playing');
  // While it plays there is nothing to do.
  player.networkIsBack();
  await pass(1000);
  expect(video.opened).toHaveLength(3);
});

it('leaves alone a problem of the account when the network comes back', async () => {
  video.behavior = () => 'refuses';
  player.play(fakeTarget('a', 'expired'));
  await pass(2000);
  player.networkIsBack();
  expect(status()).toBe('failed');
});

it('tries again when asked, and also when opened again after a failure', async () => {
  video.behavior = () => 'refuses';
  const a = fakeTarget('a', 'expired');
  player.play(a);
  await pass(1000);
  player.retry();
  expect(status()).toBe('tuning');
  await pass(1500);
  expect(status()).toBe('failed');
  video.behavior = () => ({ picture: 100 });
  player.play(a);
  await pass(1500);
  expect(status()).toBe('playing');
  player.retryIfFailed();
  expect(status()).toBe('playing');
});

it('lets go of everything while the app is hidden, and returns to the present', async () => {
  player.play(fakeTarget('a'));
  await pass(1000);
  player.suspend();
  expect(video.src).toBe('');
  expect(player.getState()).toMatchObject({ status: 'idle', target: 'a' });
  await pass(60_000);
  expect(video.opened).toHaveLength(1);
  player.resume();
  await pass(1000);
  expect(status()).toBe('playing');
  player.resume();
  expect(video.opened).toHaveLength(2);
});

it('opens after the return what was asked for while hidden', async () => {
  player.suspend();
  player.play(fakeTarget('a'));
  player.play(fakeTarget('b'));
  player.retry();
  await pass(1000);
  expect(video.opened).toHaveLength(0);
  player.resume();
  await pass(1000);
  expect(video.opened).toEqual(['http://tv.example.com/b']);
});

it('stops in the middle of anything', async () => {
  for (const ms of [0, 40, 60, 700, 1200]) {
    video.behavior = () => 'refuses';
    player.play(fakeTarget(`t${ms}`));
    await pass(ms);
    player.stop();
    const opened = video.opened.length;
    await pass(60_000);
    expect(video.opened).toHaveLength(opened);
    expect(status()).toBe('idle');
  }
});

it('says when the service of the User-Agent does not answer', async () => {
  const target = fakeTarget('a');
  target.open = () => Promise.reject(new Failure('service'));
  player.play(target);
  await pass(3000);
  expect(player.getState()).toMatchObject({ status: 'failed', problem: 'service' });
  expect(target.diagnoses).toBe(0);
});

it('uses the reserve for a stream that the TV refuses, and starts with it next time', async () => {
  const a = fakeTarget('a', 'format', { hasReserve: true });
  video.behavior = () => 'refuses';
  player.play(a);
  await pass(3000);
  expect(status()).toBe('playing');
  expect(reserve.created).toHaveLength(1);
  expect(a.diagnoses).toBe(0);
  // Another channel may be one that the TV plays.
  video.behavior = () => ({ picture: 100 });
  player.play(fakeTarget('b', 'format', { hasReserve: true }));
  await pass(2000);
  expect(status()).toBe('playing');
  expect(video.opened).toContain('http://tv.example.com/b');
  expect(reserve.destroyed).toBe(1);
  player.play(a);
  await pass(2000);
  expect(status()).toBe('playing');
  expect(reserve.created).toHaveLength(2);
  // HLS stays with the player of the TV.
  video.behavior = () => ({ picture: 100 });
  player.play(fakeTarget('c'));
  await pass(2000);
  expect(video.opened).toContain('http://tv.example.com/c');
});

it('uses the reserve for a stream that the TV opens without a picture', async () => {
  video.behavior = () => 'hangs';
  player.play(fakeTarget('a', 'format', { hasReserve: true }));
  await pass(22_000);
  expect(status()).toBe('playing');
  expect(reserve.created).toHaveLength(1);
});

it('blames the format when neither of the players opens it', async () => {
  video.behavior = () => 'refuses';
  reserve.works = false;
  player.play(fakeTarget('a', 'format', { hasReserve: true }));
  await pass(3000);
  expect(player.getState()).toMatchObject({ status: 'failed', problem: 'format' });
  expect(reserve.created).toHaveLength(1);
});

it('goes without a reserve where it does not exist', async () => {
  video.behavior = () => 'refuses';
  reserve.supported = false;
  player.play(fakeTarget('a', 'format', { hasReserve: true }));
  await pass(3000);
  expect(status()).toBe('failed');
  expect(reserve.created).toHaveLength(0);
});

it('does not change the player because of one refusal', async () => {
  let refusals = 1;
  video.behavior = () => (refusals-- > 0 ? 'refuses' : { picture: 100 });
  player.play(fakeTarget('a', 'format', { hasReserve: true }));
  await pass(3000);
  expect(status()).toBe('playing');
  expect(video.opened).toHaveLength(2);
  expect(reserve.created).toHaveLength(0);
});

it('waits longer for a stream that is on its way', async () => {
  video.behavior = () => ({ picture: 32_000 });
  player.play(fakeTarget('a', 'format'));
  await pass(33_000);
  expect(status()).toBe('playing');
  expect(video.opened).toHaveLength(1);
});

it('blames the format of a silent stream only after a second try', async () => {
  video.behavior = () => 'hangs';
  player.play(fakeTarget('a', 'format'));
  await pass(21_000);
  expect(status()).toBe('tuning');
  expect(video.opened).toHaveLength(2);
  await pass(21_000);
  expect(player.getState()).toMatchObject({ status: 'failed', problem: 'format' });
});

it('blames the delay when the TV read the stream and showed nothing', async () => {
  video.behavior = () => ({ picture: 1e9 });
  player.play(fakeTarget('a', 'format'));
  await pass(41_000);
  expect(player.getState()).toMatchObject({ status: 'failed', problem: 'timeout' });
});

it('does not take the jump to the present for a picture', async () => {
  video.offset = 5000;
  video.behavior = () => ({ picture: 1e9 });
  player.play(fakeTarget('a', 'format', { hasReserve: true }));
  await pass(5000);
  expect(status()).toBe('tuning');
  // Without a picture, the reserve still has its turn.
  await pass(40_000);
  expect(status()).toBe('playing');
  expect(reserve.created).toHaveLength(1);
});

it('shows the picture at the first step of a clock that changes slowly', async () => {
  video.step = 0.5;
  video.behavior = () => ({ picture: 2000 });
  player.play(fakeTarget('a'));
  await pass(2400);
  expect(status()).toBe('tuning');
  await pass(300);
  expect(status()).toBe('playing');
});

it('does not take a clock that trembles for a picture', async () => {
  let at = 0;
  vi.spyOn(video, 'currentTime', 'get').mockImplementation(() => 5000 + (at++ % 2) * 0.1);
  video.behavior = () => ({ picture: 1e9 });
  player.play(fakeTarget('a'));
  await pass(5000);
  expect(status()).toBe('tuning');
});

it('insists on playing when the first request is refused', async () => {
  video.refusesToPlay = true;
  player.play(fakeTarget('a'));
  await pass(1000);
  expect(status()).toBe('tuning');
  video.refusesToPlay = false;
  await pass(1000);
  expect(status()).toBe('playing');
});

it('does not wait forever for the cause', async () => {
  video.behavior = () => 'refuses';
  const target = fakeTarget('a');
  let stopped = false;
  target.diagnose = (_stream, signal) => {
    signal.addEventListener('abort', () => (stopped = true));
    return new Promise(() => undefined);
  };
  player.play(target);
  await pass(12_000);
  expect(status()).toBe('tuning');
  await pass(6000);
  expect(player.getState()).toMatchObject({ status: 'failed', problem: 'timeout' });
  expect(stopped).toBe(true);
});

it('says that it reconnects while it looks for the cause', async () => {
  const target = fakeTarget('a');
  target.diagnose = () => new Promise(() => undefined);
  player.play(target);
  await pass(2000);
  video.behavior = () => 'refuses';
  video.dispatchEvent(new Event('error'));
  await pass(5000);
  expect(status()).toBe('reconnecting');
});

it('ends in a failure when the player cannot even be created', async () => {
  vi.spyOn(video, 'load').mockImplementation(() => {
    if (video.src !== '') throw new Error('no');
  });
  player.play(fakeTarget('a'));
  await pass(5000);
  expect(player.getState()).toMatchObject({ status: 'failed', problem: 'unavailable' });
});

it('shows the audio tracks and keeps the choice when the stream opens again', async () => {
  const tracks = () => ({
    length: 2,
    0: { enabled: true, language: 'por', label: '' },
    1: { enabled: false, language: 'eng', label: 'Original' },
  });
  video.audioTracks = tracks();
  player.play(fakeTarget('a'));
  await pass(1000);
  const enabled = () => player.getState().audio.map((track) => track.enabled);
  expect(enabled()).toEqual([true, false]);
  player.chooseAudio(1);
  expect(enabled()).toEqual([false, true]);
  video.audioTracks = tracks();
  video.dispatchEvent(new Event('ended'));
  await pass(3000);
  expect(status()).toBe('playing');
  expect(enabled()).toEqual([false, true]);
  // Another channel starts with its own.
  video.audioTracks = tracks();
  player.play(fakeTarget('b'));
  await pass(2000);
  expect(enabled()).toEqual([true, false]);
});
