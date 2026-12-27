import { describe, expect, it } from 'vitest';
import { chooseAddress, mergeReport, printable } from './poc-settings.mjs';

const lan = (address, internal = false) => [{ family: 'IPv4', address, internal }];

describe('chooseAddress', () => {
  it('skips loopback, containers and VPNs', () => {
    const interfaces = {
      lo: lan('127.0.0.1', true),
      wg0: lan('10.0.0.2'),
      tailscale0: lan('100.64.0.1'),
      docker0: lan('172.17.0.1'),
      wlp2s0: [{ family: 'IPv6', address: 'fe80::1', internal: false }, ...lan('192.168.0.5')],
    };
    expect(chooseAddress(interfaces)).toBe('192.168.0.5');
  });

  it('asks when there is no network or more than one', () => {
    expect(() => chooseAddress({})).toThrow('Nenhuma rede');
    expect(() => chooseAddress({ eth0: lan('10.0.0.1'), wlan0: lan('10.0.1.1') })).toThrow('HOST=');
  });
});

describe('mergeReport', () => {
  it('keeps old results and replaces repeated ones', () => {
    const previous = { results: [{ id: 'a', detail: '1' }, { id: 'b' }] };
    const merged = mergeReport(previous, { userAgent: 'x', results: [{ id: 'a', detail: '2' }] });
    expect(merged.results).toEqual([{ id: 'a', detail: '2' }, { id: 'b' }]);
    expect(mergeReport(null, { results: [{ id: 'a' }] }).results).toHaveLength(1);
  });
});

it('removes terminal codes', () => {
  expect(printable('a\u001b[31mb\nc')).toBe('a [31mb c');
});
