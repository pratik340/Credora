/**
 * Next.js instrumentation hook — runs once when the server starts (dev and
 * `next start`), making it the single boot-time gate for configuration.
 * Node runtime only: there is no edge runtime in this app.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { validateEnv } = await import('./lib/env');
    validateEnv();
  }
}
