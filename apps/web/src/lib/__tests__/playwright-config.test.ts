/**
 * Config-level regression test for playwright.config.ts (PR #28 follow-up).
 *
 * The real Playwright config is imported (not regex-scanned) so the test
 * exercises the actual exported object. The config's module scope runs
 * requireApprovedE2eDatabase(), so an APPROVED disposable E2E database URL
 * must be set before the dynamic import — this is a throwaway string that
 * only satisfies the validator; nothing connects to it.
 *
 * Regression: reuseExistingServer must be hard `false` so a run on a
 * busy port 3100 fails instead of silently testing against a pre-existing
 * server of unknown provenance (previously `!process.env.CI`).
 */
import { describe, it, expect } from 'vitest';
import type { PlaywrightTestConfig } from '@playwright/test';

// Approved disposable target shape (see e2e/lib/db-isolation.ts): host
// 127.0.0.1, database credora_test. Never used for a connection here.
process.env.E2E_DATABASE_URL = 'postgresql://e2e:e2e@127.0.0.1:5432/credora_test';

describe('playwright.config webServer', () => {
  it('never reuses a pre-existing server (reuseExistingServer is hard false)', async () => {
    const config: PlaywrightTestConfig = (await import('../../../playwright.config'))
      .default as PlaywrightTestConfig;

    const webServer = config.webServer;
    if (!webServer || Array.isArray(webServer)) {
      throw new Error('playwright.config must export a single webServer object');
    }
    expect(webServer.reuseExistingServer).toBe(false);
  });
});
