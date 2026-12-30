import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Player } from './player';
import { FakeVideo, fakeTarget, type FakeTarget } from './testing';

vi.mock('mpegts.js', () => ({
  default: {
    BaseLoader: vi.fn(),
    LoggingControl: {},
    isSupported: () => true,
    createPlayer: vi.fn(),
    Events: {},
  },
}));

let video: FakeVideo;
let player: Player;
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const status = () => player.getState().status;
const at = () => player.getTime().position;

const film = (...given: Parameters<typeof fakeTarget>): FakeTarget => {
  const target = fakeTarget(...given);
  target.recorded = true;
  return target;
};

beforeEach(() => {
  vi.useFakeTimers();
  video = new FakeVideo();
  video.duration = 6000;
  player = new Player(video.asVideo());
});

afterEach(() => {
  player.stop();
  vi.useRealTimers();
});

it('begins where the user stopped, and says so before the picture', async () => {
  player.play(film('a'), 1200);
  expect(at()).toBe(1200);
  await wait(2000);
  expect(video.seeks).toEqual([1200]);
  expect(status()).toBe('playing');
  expect(at()).toBeGreaterThan(1200);
  expect(player.getTime()).toMatchObject({ duration: 6000, startedOver: false });
});

it('begins at zero without going anywhere', async () => {
  player.play(film('a'));
  await wait(2000);
  expect(video.seeks).toEqual([]);
  expect(at()).toBeGreaterThan(0);
});

it('turns several presses into one move, which shows at once', async () => {
  player.play(film('a'));
  await wait(2000);
  for (let step = 1; step <= 5; step += 1) {
    player.seek(step * 100);
    await wait(100);
  }
  expect(at()).toBe(500);
  expect(video.seeks).toEqual([]);
  await wait(300);
  expect(status()).toBe('buffering');
  await wait(1500);
  expect(video.seeks).toEqual([500]);
  expect(status()).toBe('playing');
  expect(at()).toBeGreaterThan(500);
});

it('does not go before the beginning nor over the end', async () => {
  player.play(film('a'), 60);
  await wait(2000);
  player.seek(-50);
  expect(at()).toBe(0);
  await wait(2000);
  expect(status()).toBe('playing');
  player.seek(99_999);
  expect(at()).toBe(5997);
});

it('stays paused for as long as the user wants, and goes on from there', async () => {
  player.play(film('a'), 300);
  await wait(3000);
  player.pause();
  expect(status()).toBe('paused');
  const before = at();
  await wait(60 * 60 * 1000);
  expect(status()).toBe('paused');
  expect(video.opened).toHaveLength(1);
  expect(at()).toBeCloseTo(before, 0);
  player.unpause();
  await wait(1000);
  expect(status()).toBe('playing');
  expect(at()).toBeGreaterThan(before);
});

it('goes to another point while paused, without playing', async () => {
  player.play(film('a'));
  await wait(2000);
  player.pause();
  player.seek(900);
  await wait(2000);
  expect(status()).toBe('paused');
  expect(at()).toBe(900);
  expect(video.paused).toBe(true);
});

it('can be paused before the picture', async () => {
  video.behavior = () => ({ picture: 3000 });
  player.play(film('a'), 100);
  player.pause();
  await wait(1000);
  expect(status()).toBe('paused');
  player.unpause();
  await wait(5000);
  expect(status()).toBe('playing');
});

it('goes back to the same point when the stream stops', async () => {
  player.play(film('a'), 1000);
  await wait(5000);
  const before = at();
  video.dispatchEvent(new Event('error'));
  await wait(100);
  expect(status()).toBe('reconnecting');
  expect(at()).toBeCloseTo(before, 0);
  await wait(5000);
  expect(status()).toBe('playing');
  expect(video.opened).toHaveLength(2);
  expect(Math.abs((video.seeks[1] ?? 0) - before)).toBeLessThan(1);
});

it('goes back to the same point when the app returns', async () => {
  player.play(film('a'), 1000);
  await wait(3000);
  player.suspend();
  expect(at()).toBeGreaterThan(1000);
  player.resume();
  await wait(3000);
  expect(video.seeks[1]).toBeGreaterThan(1000);
  expect(status()).toBe('playing');
});

it('insists when the TV does not move, and then goes on from the beginning', async () => {
  video.onSeek = 'ignores';
  player.play(film('a'), 1000);
  await wait(5000);
  expect(video.seeks).toEqual([1000, 1000]);
  expect(status()).toBe('playing');
  expect(player.getTime().startedOver).toBe(true);
  expect(at()).toBeLessThan(10);
});

it('opens from the beginning a film that stops at every move', async () => {
  video.onSeek = 'hangs';
  player.play(film('a'), 1000);
  await wait(120_000);
  expect(status()).toBe('playing');
  expect(video.seeks).toEqual([1000, 1000]);
  expect(player.getTime().startedOver).toBe(true);
});

it('waits longer for a move than for a picture that stopped', async () => {
  player.play(film('a'));
  await wait(3000);
  video.onSeek = 'hangs';
  player.seek(500);
  await wait(18_000);
  expect(status()).toBe('buffering');
  expect(video.opened).toHaveLength(1);
});

it('stays paused when the connection ends, and opens again only when asked', async () => {
  player.play(film('a'), 1000);
  await wait(3000);
  player.pause();
  await wait(1000);
  video.dispatchEvent(new Event('error'));
  await wait(60 * 60 * 1000);
  expect(status()).toBe('paused');
  expect(video.opened).toHaveLength(1);
  player.seek(2000);
  expect(at()).toBe(2000);
  player.unpause();
  await wait(5000);
  expect(status()).toBe('playing');
  expect(at()).toBeGreaterThan(2000);
  expect(video.opened).toHaveLength(2);
});

it('ends at the end', async () => {
  player.play(film('a'), 5990);
  await wait(3000);
  video.end();
  await wait(100);
  expect(status()).toBe('ended');
  expect(video.src).toBe('');
  // Again, from the beginning.
  player.play(film('a'), 0);
  await wait(3000);
  expect(status()).toBe('playing');
  expect(at()).toBeLessThan(10);
});

it('tells a connection that was cut from the end, but only once', async () => {
  player.play(film('a'), 1000);
  await wait(3000);
  video.end();
  await wait(4000);
  expect(status()).toBe('playing');
  expect(at()).toBeGreaterThan(1000);
  video.end();
  await wait(100);
  expect(status()).toBe('ended');
});

it('ends a video of unknown length', async () => {
  video.duration = Infinity;
  player.play(film('a'));
  await wait(3000);
  expect(player.getTime().duration).toBeNull();
  video.end();
  await wait(100);
  expect(status()).toBe('ended');
});

it('tries again from the same place after an error', async () => {
  let isDown = false;
  video.behavior = () => (isDown ? 'refuses' : { picture: 100 });
  player.play(film('a'), 1000);
  await wait(3000);
  isDown = true;
  video.dispatchEvent(new Event('error'));
  await wait(90_000);
  expect(status()).toBe('failed');
  isDown = false;
  player.retry();
  await wait(3000);
  expect(status()).toBe('playing');
  expect(at()).toBeGreaterThan(1000);
});

it('leaves live TV as it was', async () => {
  player.play(fakeTarget('live'));
  await wait(2000);
  player.pause();
  player.unpause();
  player.seek(500);
  await wait(1000);
  expect(status()).toBe('playing');
  expect(video.seeks).toEqual([]);
  expect(player.getTime()).toMatchObject({ position: 0, duration: null, startedOver: false });
});

it('remembers how far the user was until the film gets there again', async () => {
  player.play(film('a'));
  await wait(3000);
  player.seek(2400);
  await wait(3000);
  expect(player.getTime().lostAt).toBeNull();
  // The TV opens it again and does not leave the beginning.
  video.onSeek = 'ignores';
  video.dispatchEvent(new Event('error'));
  await wait(20_000);
  expect(player.getTime()).toMatchObject({ startedOver: true });
  expect(at()).toBeLessThan(60);
  const { lostAt } = player.getTime();
  expect(lostAt).toBeGreaterThan(2399);
  // Looking for the place again does not give it up.
  video.onSeek = 'goes';
  player.seek(600);
  await wait(3000);
  expect(player.getTime()).toMatchObject({ startedOver: false, lostAt });
  player.seek(2500);
  await wait(3000);
  expect(player.getTime().lostAt).toBeNull();
});

it('gives up the lost place when the user wants the beginning', async () => {
  video.onSeek = 'ignores';
  player.play(film('a'), 1200);
  await wait(20_000);
  expect(player.getTime().lostAt).toBe(1200);
  player.seek(0);
  await wait(1000);
  expect(player.getTime().lostAt).toBeNull();
});

it('ends when the TV stops at the last picture without a word', async () => {
  player.play(film('a'), 5990);
  await wait(3000);
  player.seek(5997);
  await wait(3300);
  expect(at()).toBeGreaterThan(5999);
  video.frozen = true;
  await wait(4000);
  expect(status()).toBe('ended');
});
