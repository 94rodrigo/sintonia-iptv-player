import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Player } from './player';
import { FakeVideo, fakeTarget } from './testing';

let video: FakeVideo;
let player: Player;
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

const film = { ...fakeTarget('film'), recorded: true };
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const words = (mode = 'disabled') => ({ kind: 'subtitles', mode, language: '', label: '' });

it('tells the moment that the user asked for, before the video gets there', async () => {
  player.play(film);
  await wait(3000);
  player.seek(1200);
  expect(player.getMoment()).toBe(1200);
  await wait(3000);
  expect(player.getMoment()).toBeGreaterThan(1200);
  expect(player.getMoment()).toBeLessThan(1205);
});

it('stays at the same moment when the app comes back to a paused film', async () => {
  player.play(film, 1200);
  await wait(5000);
  player.pause();
  await wait(1000);
  const { position } = player.getTime();
  expect(position).toBeGreaterThan(1200);
  player.suspend();
  await wait(1000);
  player.resume();
  await wait(1000);
  // The screen draws the subtitles of a paused film.
  expect(player.getState().status).toBe('paused');
  expect(player.getTime().position).toBe(position);
  expect(player.getMoment()).toBeCloseTo(position, 0);
});

it('keeps the subtitles of the video off after the app comes back', async () => {
  video.textTracks = [words('showing')];
  player.play(film);
  await wait(3000);
  player.chooseWords(null);
  player.suspend();
  await wait(1000);
  // The TV starts over with its own choice.
  video.textTracks = [words('showing')];
  player.resume();
  await wait(3000);
  expect(video.textTracks[0]?.mode).toBe('disabled');
});

it('repeats the choice for subtitles that arrive one by one', async () => {
  player.play(film);
  await wait(3000);
  // Before the TV shows any of them.
  player.chooseWords(null);
  video.textTracks = [words('showing')];
  await wait(1000);
  expect(video.textTracks[0]?.mode).toBe('disabled');
  video.textTracks = [words(), words('showing')];
  await wait(1000);
  expect(video.textTracks.map(({ mode }) => mode)).toEqual(['disabled', 'disabled']);
  player.chooseWords(1);
  expect(player.getState().words.map(({ enabled }) => enabled)).toEqual([false, true]);
});
