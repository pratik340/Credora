/**
 * CLI gate — runs the fail-closed E2E database isolation check and exits
 * 1 with a REDACTED message if the designated E2E database is missing or
 * not an approved disposable target. Wired as the FIRST command in the
 * playwright.config.ts webServer chain, so an unapproved environment
 * aborts BEFORE `prisma migrate deploy` or app startup.
 */
import { requireApprovedE2eDatabase } from './db-isolation';

try {
  const approved = requireApprovedE2eDatabase(process.env);
  console.log(
    `E2E database isolation check passed: disposable postgres at ${approved.host} / database "${approved.database}".`,
  );
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}
