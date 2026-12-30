import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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

describe('the length of the film', () => {
  // Place.go learns the length, but does not limit where it was already sent to.
  it('does not go over the end when the user moves before the length is known', async () => {
    video.behavior = () => ({ picture: 3000 });
    player.play(film('a'));
    player.seek(99_999);
    await wait(500);
    expect(video.seeks).toEqual([5997]);
  });

  // The same, for a file that got shorter since the user stopped.
  it('does not begin over the end of the film', async () => {
    player.play(film('a'), 7000);
    await wait(500);
    expect(video.seeks[0]).toBeLessThan(6000);
  });

  it.each([NaN, 0, -1, Infinity])('plays and moves with a length of %s', async (duration) => {
    video.duration = duration;
    player.play(film('a'));
    await wait(2000);
    player.seek(700);
    await wait(2000);
    expect(status()).toBe('playing');
    expect(at()).toBeGreaterThan(700);
    expect(player.getTime().duration).toBeNull();
  });
});

describe('a file with few whole pictures', () => {
  it('stays close to where the user asked to go', async () => {
    video.early = 40;
    player.play(film('a'), 3000);
    await wait(5000);
    expect(status()).toBe('playing');
    expect(at()).toBeGreaterThan(2960);
  });

  // `startedOver` only looks at who is behind, and the notice speaks of the beginning.
  it('does not say that it began again when it only stopped a little before', async () => {
    video.early = 40;
    player.play(film('a'), 3000);
    await wait(5000);
    expect(player.getTime().startedOver).toBe(false);
  });
});

describe('the end', () => {
  // `cuts` never goes back to zero, so the second cut of a long film ends it.
  it('opens again after each cut, when the film went on in between', async () => {
    player.play(film('a'), 1000);
    await wait(3000);
    video.end();
    await wait(10 * 60_000);
    expect(status()).toBe('playing');
    expect(at()).toBeGreaterThan(1500);
    video.end();
    await wait(4000);
    expect(status()).toBe('playing');
  });

  it('ends once, even with several events and an error after it', async () => {
    player.play(film('a'), 5990);
    await wait(3000);
    video.end();
    video.end();
    video.dispatchEvent(new Event('error'));
    await wait(30_000);
    expect(status()).toBe('ended');
    expect(video.opened).toHaveLength(1);
  });

  it('ends while paused near the end', async () => {
    player.play(film('a'), 5980);
    await wait(3000);
    player.pause();
    video.end();
    await wait(1000);
    expect(status()).toBe('ended');
  });
});

describe('the app in the background', () => {
  it('goes on to where the user was going', async () => {
    player.play(film('a'), 1000);
    await wait(3000);
    video.onSeek = 'hangs';
    player.seek(2000);
    await wait(1000);
    player.suspend();
    expect(at()).toBe(2000);
    video.onSeek = 'goes';
    player.resume();
    await wait(4000);
    expect(status()).toBe('playing');
    expect(at()).toBeGreaterThan(2000);
  });

  // Place.reopen counts each return as a stream that stopped on the way.
  it('keeps the place when it leaves twice before the picture', async () => {
    video.onSeek = 'hangs';
    player.play(film('a'), 2000);
    for (let time = 0; time < 2; time += 1) {
      await wait(2000);
      player.suspend();
      player.resume();
    }
    video.onSeek = 'goes';
    await wait(4000);
    expect(status()).toBe('playing');
    expect(player.getTime().startedOver).toBe(false);
    expect(at()).toBeGreaterThan(2000);
  });

  it('comes back paused, without opening the film', async () => {
    player.play(film('a'), 1000);
    await wait(3000);
    player.pause();
    const before = at();
    player.suspend();
    await wait(1000);
    player.resume();
    await wait(60_000);
    expect(status()).toBe('paused');
    expect(video.opened).toHaveLength(1);
    expect(at()).toBeCloseTo(before, 0);
    player.unpause();
    await wait(3000);
    expect(status()).toBe('playing');
    expect(at()).toBeGreaterThan(before);
    expect(video.opened).toHaveLength(2);
  });

  it('takes another film, chosen while hidden, from its own place', async () => {
    player.play(film('a'), 1000);
    await wait(3000);
    player.suspend();
    player.play(film('b'), 40);
    await wait(1000);
    expect(video.opened).toHaveLength(1);
    player.resume();
    await wait(3000);
    expect(video.opened[1]).toContain('/b');
    expect(at()).toBeGreaterThan(40);
    expect(at()).toBeLessThan(60);
  });
});

describe('keys in a hurry', () => {
  it('ends where the last of many presses of OK left it', async () => {
    player.play(film('a'), 500);
    await wait(3000);
    for (let press = 0; press < 21; press += 1) {
      if (press % 2 === 0) player.pause();
      else player.unpause();
      await wait(20);
    }
    await wait(3000);
    expect(status()).toBe('paused');
    player.unpause();
    await wait(3000);
    expect(status()).toBe('playing');
    expect(video.opened).toHaveLength(1);
  });

  it('opens only the last film, from its own place', async () => {
    player.play(film('a'), 1000);
    player.play(film('b'), 2000);
    player.play(film('c'), 3000);
    await wait(4000);
    expect(video.opened).toHaveLength(1);
    expect(video.seeks).toEqual([3000]);
    expect(status()).toBe('playing');
  });

  it('moves while it connects again, to the new place only', async () => {
    player.play(film('a'), 1000);
    await wait(3000);
    video.dispatchEvent(new Event('error'));
    await wait(100);
    player.seek(4000);
    await wait(6000);
    expect(status()).toBe('playing');
    expect(video.seeks.slice(1)).toEqual([4000]);
    expect(at()).toBeGreaterThan(4000);
  });
});

describe('an unstable network', () => {
  it('begins where the user stopped when the network only comes back later', async () => {
    let isOff = true;
    video.behavior = () => (isOff ? 'refuses' : { picture: 100 });
    player.play(
      film('a', () => (isOff ? 'offline' : 'unavailable')),
      1500,
    );
    await wait(30_000);
    expect(player.getState()).toMatchObject({ status: 'failed', problem: 'offline' });
    isOff = false;
    player.networkIsBack();
    await wait(5000);
    expect(status()).toBe('playing');
    expect(at()).toBeGreaterThan(1500);
  });

  it('opens again from the same place when the picture stands still', async () => {
    player.play(film('a'), 1000);
    await wait(5000);
    const before = at();
    video.frozen = true;
    await wait(3000);
    expect(status()).toBe('buffering');
    // The TV may go on by itself, even after 11 s.
    await wait(20_000);
    expect(video.opened).toHaveLength(1);
    await wait(9000);
    video.frozen = false;
    await wait(5000);
    expect(status()).toBe('playing');
    expect(video.opened).toHaveLength(2);
    expect(at()).toBeGreaterThanOrEqual(before - 1);
  });

  it('keeps its place through many falls', async () => {
    player.play(film('a'), 1000);
    for (let fall = 0; fall < 8; fall += 1) {
      await wait(20_000);
      expect(status()).toBe('playing');
      video.dispatchEvent(new Event('error'));
    }
    await wait(5000);
    expect(status()).toBe('playing');
    expect(at()).toBeGreaterThan(1100);
    expect(player.getTime().startedOver).toBe(false);
  });
});
