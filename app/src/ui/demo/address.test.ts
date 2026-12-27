import { expect, it } from 'vitest';
import { normalizeAddress } from './address';

it.each([
  [' tv.example.com:8080/ ', 'http://tv.example.com:8080'],
  ['192.168.0.10:8080', 'http://192.168.0.10:8080'],
  ['HTTPS://tv.example.com/', 'HTTPS://tv.example.com'],
  ['http://tv.example.com/list.m3u?a=1', 'http://tv.example.com/list.m3u?a=1'],
  ['http://tv.example.com/folder/', 'http://tv.example.com/folder/'],
  ['not an address', 'not an address'],
  ['ftp://tv.example.com', 'ftp://tv.example.com'],
  ['', ''],
])('adjusts %j to %j', (typed, expected) => {
  expect(normalizeAddress(typed)).toBe(expected);
});
