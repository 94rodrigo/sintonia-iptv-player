import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Session } from './session';
import { Updates } from './Updates';

const SECOND = 1000;
const MINUTE = 60 * SECOND;

const state = {
  current: 'sala' as string | null,
  summaries: { sala: {} } as object,
  importing: null as object | null,
};
const lists = {
  getState: () => state,
  waitFor: () => () => undefined,
  keepStreams: vi.fn(),
  giveWay: vi.fn(),
  refresh: vi.fn(),
  refreshGuide: vi.fn(),
  retry: vi.fn(),
};
let tellPlayer: () => void = () => undefined;
const player = {
  isRecorded: false,
  state: { status: 'idle', target: null as string | null },
  getState: () => player.state,
  subscribe: (listener: () => void) => {
    tellPlayer = listener;
    return () => undefined;
  },
};
let isWhole = false;
const screen = {
  player,
  forget: vi.fn(),
  isBusy: () => isWhole || ['tuning', 'buffering', 'reconnecting'].includes(player.state.status),
};
vi.mock('../state/ListsContext', () => ({
  useLists: () => lists,
  useListsState: (choose: (all: typeof state) => unknown) => choose(state),
}));
vi.mock('./PlayerContext', () => ({ useScreen: () => screen }));

const session = { flush: vi.fn(), stop: vi.fn() } as unknown as Session;
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
const key = () => fireEvent.keyDown(document.body, { keyCode: 40 });
const play = (status: string, target = 'one') => {
  player.state = { status, target };
  tellPlayer();
};
/** A key every five seconds. */
const browse = async (ms: number) => {
  for (let time = 0; time < ms; time += 5 * SECOND) {
    key();
    await pass(5 * SECOND);
  }
};

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance'],
  });
  isWhole = false;
  player.isRecorded = false;
  player.state = { status: 'idle', target: null };
  state.summaries = { sala: {} };
  state.importing = null;
  render(<Updates session={session} />);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
});

it('begins after a while without a key, and only once', async () => {
  await pass(25 * SECOND);
  expect(lists.refresh).not.toHaveBeenCalled();
  await pass(15 * SECOND);
  expect(lists.refresh).toHaveBeenCalledExactlyOnceWith({ returning: false });
  expect(lists.refreshGuide).toHaveBeenCalled();
  await pass(5 * MINUTE);
  expect(lists.refresh).toHaveBeenCalledOnce();
});

it('waits for who goes through the lists, but not forever', async () => {
  await browse(14 * MINUTE);
  expect(lists.refresh).not.toHaveBeenCalled();
  expect(lists.refreshGuide).not.toHaveBeenCalled();
  await browse(2 * MINUTE);
  expect(lists.refresh).toHaveBeenCalledOnce();
});

it('takes the time when a channel plays, once it has what it needs', async () => {
  isWhole = true;
  play('tuning');
  await pass(50 * SECOND);
  play('playing');
  await pass(50 * SECOND);
  expect(lists.refresh).not.toHaveBeenCalled();
  await pass(20 * SECOND);
  expect(lists.refresh).toHaveBeenCalledOnce();
});

it('counts again when the user changes the channel', async () => {
  isWhole = true;
  play('playing');
  await pass(40 * SECOND);
  key();
  play('playing', 'two');
  await pass(50 * SECOND);
  expect(lists.refresh).not.toHaveBeenCalled();
  await pass(20 * SECOND);
  expect(lists.refresh).toHaveBeenCalledOnce();
});

it('leaves a picture that never plays for long alone for two hours', async () => {
  isWhole = true;
  for (let time = 0; time < 115; time += 1) {
    play('playing');
    await pass(40 * SECOND);
    play('reconnecting');
    await pass(20 * SECOND);
  }
  expect(lists.refresh).not.toHaveBeenCalled();
  await pass(10 * MINUTE);
  expect(lists.refresh).toHaveBeenCalledOnce();
});

it('never disputes the network with a film', async () => {
  isWhole = true;
  player.isRecorded = true;
  play('playing');
  await pass(3 * 60 * MINUTE);
  expect(lists.refresh).not.toHaveBeenCalled();
  expect(lists.retry).not.toHaveBeenCalled();
});

it('does not count a film as time going through the lists', async () => {
  await browse(5 * SECOND);
  isWhole = true;
  player.isRecorded = true;
  play('playing');
  await pass(20 * MINUTE);
  isWhole = false;
  player.isRecorded = false;
  play('idle');
  await browse(5 * MINUTE);
  expect(lists.refresh).not.toHaveBeenCalled();
  expect(lists.refreshGuide).not.toHaveBeenCalled();
});

it('does not count the channels as time going through the lists', async () => {
  isWhole = true;
  for (let time = 0; time < 20; time += 1) {
    play('tuning', `${time}`);
    await browse(MINUTE);
  }
  isWhole = false;
  play('idle');
  await browse(5 * MINUTE);
  expect(lists.refresh).not.toHaveBeenCalled();
});

it('does not forget the update while another list arrives', async () => {
  state.importing = {};
  await pass(MINUTE);
  expect(lists.refresh).not.toHaveBeenCalled();
  state.importing = null;
  await pass(10 * SECOND);
  expect(lists.refresh).toHaveBeenCalledOnce();
});

it('begins nothing while the app is hidden', async () => {
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  await pass(MINUTE);
  window.dispatchEvent(new Event('online'));
  expect(lists.refresh).not.toHaveBeenCalled();
  expect(lists.retry).not.toHaveBeenCalled();
  hidden.mockRestore();
});

it('does not make wait who has no list yet', async () => {
  state.summaries = {};
  key();
  await pass(4 * SECOND);
  expect(lists.refresh).toHaveBeenCalledOnce();
});

it('gives way to a picture that stopped to fill up', async () => {
  play('playing');
  await pass(SECOND);
  expect(lists.giveWay).not.toHaveBeenCalled();
  play('buffering');
  play('buffering');
  expect(lists.giveWay.mock.calls).toEqual([[10_000]]);
});

it('tries again when the network is back, unless somebody is using the TV', async () => {
  key();
  await pass(SECOND);
  window.dispatchEvent(new Event('online'));
  expect(lists.retry).not.toHaveBeenCalled();
  // It is not forgotten: it only waits for the user.
  await pass(40 * SECOND);
  expect(lists.retry.mock.calls[0]).toEqual([{ online: true }]);
  expect(lists.retry).toHaveBeenLastCalledWith({ online: false });
  lists.retry.mockClear();
  window.dispatchEvent(new Event('online'));
  expect(lists.retry).toHaveBeenCalledExactlyOnceWith({ online: true });
});
