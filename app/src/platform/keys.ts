/** Key codes sent by LG remotes. */
export const KEY = {
  left: 37,
  up: 38,
  right: 39,
  down: 40,
  ok: 13,
  back: 461,
  play: 415,
  pause: 19,
  stop: 413,
  rewind: 412,
  forward: 417,
  /** Page Up and Down. LG keeps the channel keys to itself, so these may never come. */
  channelUp: 33,
  channelDown: 34,
  escape: 27,
  /** Not keys: the pointer of the Magic Remote appeared, or went away. */
  pointerShown: 1536,
  pointerHidden: 1537,
} as const;

const SILENT: readonly number[] = [KEY.back, KEY.escape, KEY.pointerShown, KEY.pointerHidden];

/** Whether it says that the user wants the controls of the video. */
export const wakesControls = (keyCode: number): boolean => !SILENT.includes(keyCode);
