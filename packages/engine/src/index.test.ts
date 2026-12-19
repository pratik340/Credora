import { describe, expect, it } from 'vitest';
import { parsePaise, rupeesToPaise, serializePaise } from './index.js';

describe('money serialization contract (blueprint §7)', () => {
  it('round-trips BigInt paise through the string boundary exactly', () => {
    for (const amount of [0n, 1n, 99n, 1500000n, 123456789012345678901234567890n]) {
      expect(parsePaise(serializePaise(amount))).toBe(amount);
    }
  });

  it('survives amounts beyond Number.MAX_SAFE_INTEGER without precision loss', () => {
    // 2^53 paise is far past any real balance, but the contract must hold anyway.
    const huge = 2n ** 53n + 7n;
    expect(parsePaise(serializePaise(huge))).toBe(huge);
  });

  it('serializes to a string, never a JSON number', () => {
    expect(serializePaise(1500000n)).toBe('1500000');
    expect(JSON.parse(JSON.stringify({ amountPaise: serializePaise(1500000n) }))).toEqual({
      amountPaise: '1500000',
    });
  });

  it('rejects non-integer garbage on parse', () => {
    expect(() => parsePaise('15.5')).toThrow();
    expect(() => parsePaise('1e6')).toThrow();
    expect(() => parsePaise('')).toThrow();
    expect(() => parsePaise(' 1')).toThrow();
    expect(() => parsePaise('+1')).toThrow();
  });

  it('handles negative paise where the contract allows signed values', () => {
    expect(parsePaise('-150')).toBe(-150n);
    expect(serializePaise(-150n)).toBe('-150');
  });
});

describe('rupeesToPaise', () => {
  it('converts rupees exactly with integer math', () => {
    expect(rupeesToPaise(150000n)).toBe(15000000n);
    expect(rupeesToPaise(1n, 50n)).toBe(150n);
  });
});
