# Credora
India-first credit health platform that helps users understand their credit profile, identify improvement opportunities, and build better financial habits through personalized insights and actionable recommendations.

## Development

Requirements: Node 20+, PostgreSQL 14+.

```bash
cp .env.example .env          # then edit DATABASE_URL and NEXTAUTH_SECRET
npm install
npx prisma migrate deploy     # or: npx prisma migrate dev (creates migrations)
npx tsx prisma/seed.ts        # seeds a clearly-labeled DEMO profile only
npm run dev
```

## Checks

```bash
npm run typecheck   # strict TypeScript, both workspaces
npm run lint        # ESLint, including the engine import boundary
npm test            # Vitest unit + flow tests
npm run build       # production build
```

## E2E smoke test

The keyboard-only Playwright smoke (`npm run test:e2e`) migrates, seeds, and
serves against a DESIGNATED disposable PostgreSQL database, validated
fail-closed before anything runs (`apps/web/e2e/lib/db-isolation.ts`):

- Set **`E2E_DATABASE_URL`** — the only variable the E2E suite reads. There
  is no fallback to the general-purpose `DATABASE_URL`, which may point at a
  production-like database.
- Only disposable local targets are approved: host `localhost`/`127.0.0.1`
  with database `credora_test` (local) or `credora_e2e` (the CI
  `e2e-keyboard-smoke` service). Anything else — remote host, unapproved
  name, missing config — aborts before `prisma migrate deploy` or app
  startup, with credentials redacted in the error.

Local disposable setup (password is local-only; pick anything):

```bash
sudo -u postgres createdb credora_test
sudo -u postgres psql -c "ALTER USER postgres PASSWORD 'test';"
export E2E_DATABASE_URL="postgresql://postgres:test@localhost:5432/credora_test"
npm run test:e2e -w @credora/web
```

## Repository layout

- `apps/web` — Next.js App Router: UI, server actions, auth (email-first; sessions via NextAuth Credentials only)
- `packages/engine` — pure TypeScript analysis engine; imports no framework, database, or app code (enforced by lint)
- `prisma/` — schema (money is BigInt paise; amounts serialize as base-10 strings at JSON boundaries) and the guarded demo seeder

All product and architecture decisions follow the approved technical blueprint (rev 3). The MVP uses user-entered or clearly-labeled simulated data only — no credit bureau or account-aggregator integration, no score-improvement guarantees.
