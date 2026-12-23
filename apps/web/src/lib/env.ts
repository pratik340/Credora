/**
 * Production environment validation — the app fails loudly at boot when
 * critical configuration is missing instead of silently defaulting and
 * failing later on first use (P5 audit Dep-3). Values are never logged.
 */

export class MissingEnvError extends Error {
  /** @param {string[]} names env var names that are required and absent. */
  constructor(names: string[]) {
    super(
      `Missing required production environment variables: ${names.join(', ')}. ` +
        `Set them in the deployment environment before starting the server ` +
        `(see .env.example for what each one is for).`,
    );
    this.name = 'MissingEnvError';
  }
}

/** Vars the server cannot run correctly in production without. */
const REQUIRED_PRODUCTION_ENV_VARS = [
  // Prisma connection string; the client fails on first query without it,
  // which is too late to be discoverable.
  'DATABASE_URL',
  // NextAuth v4 throws on a missing secret only at first auth use; validate
  // at boot instead. Must be a strong random value (openssl rand -base64 32).
  'NEXTAUTH_SECRET',
  // Absolute origin: session cookies, NextAuth redirects, and the auth
  // context's app origin all derive from it.
  'NEXTAUTH_URL',
] as const;

/**
 * Throws a single error naming every missing production env var (one boot,
 * one complete diagnosis — never one failure at a time). Values are never
 * read into the error or any log.
 *
 * @param {Record<string, string | undefined>} [env] environment to validate (tests inject).
 * @returns {void} nothing — throws {@link MissingEnvError} when incomplete.
 */
export function validateProductionEnv(env: Record<string, string | undefined> = process.env): void {
  const missing = REQUIRED_PRODUCTION_ENV_VARS.filter((name) => {
    const value = env[name];
    return value === undefined || value.trim() === '';
  });
  if (missing.length > 0) throw new MissingEnvError(missing);
}

/**
 * Dev affordance: in development the same vars may be absent (Next dev works
 * with partial config), so validation is production-only.
 *
 * @param {Record<string, string | undefined>} [env] environment to validate (tests inject).
 * @returns {void} nothing.
 */
export function validateEnv(env: Record<string, string | undefined> = process.env): void {
  if (process.env.NODE_ENV === 'production') validateProductionEnv(env);
}
