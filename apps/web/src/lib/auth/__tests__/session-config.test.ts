import { describe, expect, it } from 'vitest';
import { authOptions } from '../options';

// Session-lifetime regression for the P5 locked decision (7 days). The
// version-based invalidation behavior the decision requires preserved is
// regression-covered by auth-regression.test.ts (same-second staleness,
// reset version bumps) — this file pins only the new configuration.
describe('NextAuth session configuration (P5 locked decision)', () => {
  it('pins the JWT session lifetime to 7 days', () => {
    expect(authOptions.session?.strategy).toBe('jwt');
    expect(authOptions.session?.maxAge).toBe(7 * 24 * 60 * 60);
  });
});
