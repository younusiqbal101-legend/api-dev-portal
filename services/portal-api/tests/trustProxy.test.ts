/**
 * The login rate limit counts per client address (req.ip). Behind a local proxy (Vite dev proxy, a cloudflared tunnel)
 * every request comes from 127.0.0.1, so the client address must come from X-Forwarded-For, trusted from loopback only.
 */
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { config, parseTrustProxy } from '../src/config';

describe('trust proxy', () => {
  it('parses the TRUST_PROXY setting', () => {
    expect(parseTrustProxy('loopback')).toBe('loopback');
    expect(parseTrustProxy('false')).toBe(false);
    expect(parseTrustProxy('')).toBe(false);
    expect(parseTrustProxy('true')).toBe(true);
    expect(parseTrustProxy('1')).toBe(1);
    expect(parseTrustProxy(' 10.0.0.0/8, loopback ')).toBe('10.0.0.0/8, loopback');
  });

  it('defaults to loopback: a local proxy may set the client address, a remote client may not', () => {
    expect(config.trustProxy).toBe('loopback');
    const trust = createApp().get('trust proxy fn') as (addr: string, i: number) => boolean;
    expect(trust('127.0.0.1', 0)).toBe(true);
    expect(trust('::1', 0)).toBe(true);
    expect(trust('203.0.113.7', 0)).toBe(false);
  });
});
