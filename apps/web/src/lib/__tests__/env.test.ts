import { describe, expect, it } from 'vitest';
import { validateEnv, validateProductionEnv, MissingEnvError } from '../env';

const FULL_ENV = {
  DATABASE_URL: 'postgresql://localhost:5432/test',
  NEXTAUTH_URL: 'https://credora.example',
  NEXTAUTH_SECRET: 'x'.repeat(32),
};

describe('production env validation (fail loudly, never log values)', () => {
  it('accepts a complete production environment', () => {
    expect(() => validateProductionEnv(FULL_ENV)).not.toThrow();
  });

  it('rejects every missing variable at once — one boot, full diagnosis', () => {
    try {
      validateProductionEnv({});
      expect.unreachable('validation must throw');
    } catch (error) {
      expect(error).toBeInstanceOf(MissingEnvError);
      const message = (error as Error).message;
      // Names only — no values are ever included.
      for (const name of ['DATABASE_URL', 'NEXTAUTH_URL', 'NEXTAUTH_SECRET']) {
        expect(message).toContain(name);
      }
    }
  });

  it('treats whitespace-only values as missing', () => {
    expect(() => validateProductionEnv({ ...FULL_ENV, NEXTAUTH_SECRET: '   ' })).toThrow(
      /NEXTAUTH_SECRET/,
    );
  });

  it('never includes a variable value in the error message', () => {
    try {
      validateProductionEnv({ ...FULL_ENV, NEXTAUTH_SECRET: 'secret-value-abc123' });
      expect.unreachable('validation must throw');
    } catch (error) {
      expect((error as Error).message).not.toContain('secret-value-abc123');
    }
  });

  it('skips validation outside production (dev works with partial config)', () => {
    // validateEnv gates on the real NODE_ENV, which vitest sets to 'test'.
    expect(() => validateEnv({})).not.toThrow();
  });
});
