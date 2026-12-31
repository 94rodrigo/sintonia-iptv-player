'use strict';

const MAX_FILE_BYTES = 400 * 1024 * 1024;
const TYPES = ['xtream', 'm3u', 'file'];
const OUTPUTS = ['hls', 'ts'];
const LENGTHS = {
  name: 40,
  address: 2048,
  username: 256,
  password: 256,
  guide: 2048,
  userAgent: 512,
};

/**
 * What the page may send, and nothing else: known fields, short and without
 * control characters. Returns a clean copy, or null. Whether the addresses
 * make sense is for the app to say, with the same rules as its own form.
 */
function readList(data) {
  if (!data || typeof data !== 'object' || !TYPES.includes(data.type)) return null;
  const list = { type: data.type, output: OUTPUTS.includes(data.output) ? data.output : 'hls' };
  const names = Object.keys(LENGTHS);
  for (let index = 0; index < names.length; index += 1) {
    const name = names[index];
    const value = data[name] === undefined ? '' : data[name];
    if (typeof value !== 'string' || value.length > LENGTHS[name]) return null;
    // eslint-disable-next-line no-control-regex
    if (/[\u0000-\u001f\u007f]/.test(value)) return null;
    list[name] = value;
  }
  if (data.type !== 'file') return list;
  if (!Number.isSafeInteger(data.size) || data.size <= 0 || data.size > MAX_FILE_BYTES) return null;
  return Object.assign(list, { size: data.size, address: '', username: '', password: '' });
}

/** A key of a provider of subtitles, or null. Only the letters that such keys have. */
function readKey(value) {
  return typeof value === 'string' && /^[\w.~+/=-]{8,256}$/.test(value) ? value : null;
}

module.exports = { readKey, readList };
