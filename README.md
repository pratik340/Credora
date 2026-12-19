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

## Repository layout

- `apps/web` — Next.js App Router: UI, server actions, auth (email-first; sessions via NextAuth Credentials only)
- `packages/engine` — pure TypeScript analysis engine; imports no framework, database, or app code (enforced by lint)
- `prisma/` — schema (money is BigInt paise; amounts serialize as base-10 strings at JSON boundaries) and the guarded demo seeder

All product and architecture decisions follow the approved technical blueprint (rev 3). The MVP uses user-entered or clearly-labeled simulated data only — no credit bureau or account-aggregator integration, no score-improvement guarantees.
