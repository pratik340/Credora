import { describe, expect, it } from 'vitest';
import { resolveClientIp } from '../client-ip';

function h(map: Record<string, string>): Headers {
  return new Headers(map);
}

describe('shared client-IP resolver (trusted-proxy contract)', () => {
  it('takes the LAST x-forwarded-for entry — the trusted proxy\u2019s observed peer', () => {
    // Client-suppliedspoof attempt on the left; the proxy appends the real peer.
    expect(
      resolveClientIp(h({ 'x-forwarded-for': '6.6.6.6, 7.7.7.7, 203.0.113.9' })),
    ).toBe('203.0.113.9');
    expect(resolveClientIp(h({ 'x-forwarded-for': '203.0.113.9' }))).toBe('203.0.113.9');
  });

  it('ignores client-spoofed earlier entries even when they look like IPs', () => {
    // The first entry is client-supplied; the proxy-appended peer is last.
    expect(resolveClientIp(h({ 'x-forwarded-for': '1.2.3.4, 203.0.113.9' }))).toBe('203.0.113.9');
  });

  it('falls back to x-real-ip only when no forwarded chain exists', () => {
    expect(resolveClientIp(h({ 'x-real-ip': '198.51.100.7' }))).toBe('198.51.100.7');
  });

  it('prefers the forwarded chain over x-real-ip', () => {
    expect(
      resolveClientIp(h({ 'x-forwarded-for': '10.0.0.1, 203.0.113.5', 'x-real-ip': '203.0.113.5' })),
    ).toBe('203.0.113.5');
  });

  it('degrades malformed or missing headers to the shared unknown bucket (fail safe)', () => {
    expect(resolveClientIp(h({}))).toBe('unknown');
    expect(resolveClientIp(h({ 'x-forwarded-for': 'not-an-ip' }))).toBe('unknown');
    // Malformed final hop: earlier client-supplied entries are NOT trusted.
    expect(resolveClientIp(h({ 'x-forwarded-for': '1.2.3.4, garbage' }))).toBe('unknown');
    expect(resolveClientIp(h({ 'x-forwarded-for': '' }))).toBe('unknown');
    expect(resolveClientIp(h({ 'x-real-ip': '999.999.999.999' }))).toBe('unknown');
  });

  it('accepts IPv6 literals as the final hop', () => {
    expect(resolveClientIp(h({ 'x-forwarded-for': '2001:db8::1' }))).toBe('2001:db8::1');
    expect(
      resolveClientIp(h({ 'x-forwarded-for': '10.0.0.1, ::ffff:203.0.113.9' })),
    ).toBe('::ffff:203.0.113.9');
  });
});
