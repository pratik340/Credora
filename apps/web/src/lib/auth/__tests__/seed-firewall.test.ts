import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * Blueprint firewall, enforced by test: the demo seeder may create only
 * DEMO-source profiles. This greps the seeder source so a future edit that
 * writes USER_ENTERED from the seed path fails CI.
 */
const seedSource = readFileSync(
  new URL('../../../../../../prisma/seed.ts', import.meta.url),
  'utf8',
);

describe('demo/real firewall — seeder', () => {
  it('seeds only DEMO-source profiles', () => {
    expect(seedSource).toContain('ProfileSource.DEMO');
  });

  it('never writes a USER_ENTERED profile', () => {
    expect(seedSource).not.toContain('ProfileSource.USER_ENTERED');
    expect(seedSource).not.toContain('source: \'USER_ENTERED\'');
  });
});
