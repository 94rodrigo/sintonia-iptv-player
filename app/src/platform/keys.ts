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
} as const;
