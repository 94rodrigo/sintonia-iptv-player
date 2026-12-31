import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Rest } from './rest';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
});
afterEach(() => {
  vi.useRealTimers();
});

/** How long the work stops, in the time of the test. */
async function stopOf(rest: Rest): Promise<number> {
  const started = performance.now();
  const work = rest.take().then(() => performance.now() - started);
  await vi.runAllTimersAsync();
  return work;
}

it('does not stop while nobody is using the TV', async () => {
  expect(await stopOf(new Rest())).toBe(0);
});

it('stops for as long as it was asked, once', async () => {
  const rest = new Rest();
  rest.ask(1500);
  rest.ask(200);
  expect(await stopOf(rest)).toBe(1500);
  expect(await stopOf(rest)).toBe(0);
});

it('works a little even for who never stops, so that the server does not give up', async () => {
  const rest = new Rest();
  rest.ask(60_000);
  expect(await stopOf(rest)).toBe(2000);
  expect(await stopOf(rest)).toBe(0);
  vi.advanceTimersByTime(150);
  expect(await stopOf(rest)).toBeLessThan(10);
  vi.advanceTimersByTime(100);
  expect(await stopOf(rest)).toBeGreaterThanOrEqual(2000);
});

it('stops for five minutes in all, so that the update gets to its end', async () => {
  const rest = new Rest();
  rest.ask(60 * 60_000);
  let total = 0;
  for (let time = 0; time < 400; time += 1) {
    total += await stopOf(rest);
    vi.advanceTimersByTime(250);
  }
  expect(total).toBeGreaterThanOrEqual(300_000);
  expect(total).toBeLessThan(301_000);
  expect(await stopOf(rest)).toBeLessThan(10);
});

it('stays longer when somebody goes on using the TV', async () => {
  const rest = new Rest();
  rest.ask(500);
  setTimeout(() => rest.ask(500), 400);
  expect(await stopOf(rest)).toBe(900);
});

it('listens to a message that arrived during the work', async () => {
  const rest = new Rest();
  await vi.advanceTimersByTimeAsync(110);
  setTimeout(() => rest.ask(300), 0);
  expect(await stopOf(rest)).toBeGreaterThanOrEqual(300);
});
