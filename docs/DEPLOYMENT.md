# Deployment Runbook

Operational guide for deploying and running the Credora web app in production.
Development setup lives in the [README](../README.md); this document covers the
deploy sequence, health probes, rollback, and the operational contracts the
code assumes.

> **Deployment target: PENDING — provider not confirmed.**
> The technical blueprint (Rev 3) identifies Vercel (Mumbai region) as the
> intended target, but the platform owner has not confirmed it. Every step
> below is written to be provider-agnostic. Steps that only make sense once a
> provider is chosen are marked **[PENDING — provider not confirmed]** and
> must be filled in before the first production deploy.

## 1. Environment variables

| Variable | Required in production | Enforced when | Purpose |
| --- | --- | --- | --- |
| `DATABASE_URL` | Yes | Boot | PostgreSQL connection string for Prisma. The client fails on first query without it, which is too late to be discoverable — hence boot validation. |
| `NEXTAUTH_URL` | Yes | Boot | Absolute origin of the app (`https://…`). Derives session-cookie scope, NextAuth redirects, and link origins. With HTTPS, cookies get the `__Secure-` prefix automatically. |
| `NEXTAUTH_SECRET` | Yes | Boot | NextAuth JWT signing secret. Sessions are 7-day JWTs signed with it. |
| `MAIL_PROVIDER` | Yes (any non-development value requires a real provider) | Feature | Must be `resend` in production. Omitting it in development selects console mail; in production a missing/misconfigured provider makes the auth flows fail explicitly rather than silently dropping mail. |
| `RESEND_API_KEY` | Yes | Feature | API key for the Resend adapter. |
| `EMAIL_FROM` | Yes | Feature | Verified sender identity, e.g. `Credora <no-reply@credora.example>`. Must be a domain verified with the mail provider. |
| `SUPPORT_CONTACT_URL` | Before launch | Feature | Support/grievance contact (`mailto:` or `https:`) shown in the privacy notice, Terms, and error states. When unset, those surfaces render an explicit "not configured" state instead of a dead link. |

**Boot enforcement.** In `NODE_ENV=production` the server validates the three
boot-required variables once at startup (the Next.js instrumentation hook in
`src/instrumentation.ts` calls `validateProductionEnv()` in `src/lib/env.ts`)
and refuses to start if any is missing or empty — a single error naming every
missing variable, with values never read into the message or any log. The
feature-gated variables are validated by the flows that consume them.

**`NEXTAUTH_SECRET` rotation.** Generate with `openssl rand -base64 32`. Never
reuse a value across environments. Rotating it invalidates every existing JWT
session — all users are signed out and must authenticate again. Treat rotation
as a maintenance event: rotate via the deployment secret store, deploy the new
value, and announce the sign-out window. Compromise of the secret is a
security incident, not a config change: rotate immediately on suspicion.

## 2. Deploy sequence

Run from the repository root on Node 20 (the version CI pins):

```bash
npm ci                      # 1. install
npx prisma generate         # 2. generate the Prisma client
npm run build               # 3. build the app (next build --webpack in apps/web)
npm run prisma:deploy       # 4. apply pending migrations
npm run start -w @credora/web   # 5. serve (next start)
```

**Why this order:**

- **`prisma generate` before `build`** — Prisma 7 does not generate the client
  during install (see the same step in CI), and the build imports
  `@prisma/client`; a skipped generate fails the build or, worse, builds
  against a stale schema.
- **`build` before `migrate deploy`** — the artifact is proven to compile
  against the checked-in schema before any irreversible database change runs.
  A build failure should never leave the database half-migrated toward code
  that does not exist.
- **`migrate deploy` before `start`** — the running server must never meet a
  schema it was not built against. Migrations are applied while the previous
  release (or nothing) is serving; `next start` comes up only after the
  schema matches the new artifact.

> **Additive vs destructive migrations.** The order above is safe only for
> **additive** migrations (new tables, new nullable columns). **Destructive**
> migrations — dropping a column the previous release still reads or writes —
> need extra sequencing: the old instances must be drained *before* the
> migration runs. See §4, "Destructive migration sequencing", before applying
> any migration that removes or renames a column.

Prisma migrations are forward-only; see §4 and §5 for what that means for
rollback, including the extra sequencing destructive migrations need.
Migration files under `prisma/migrations/` are never edited after they have
been applied anywhere — a fix is a new migration.

## 3. Health checks

`GET /api/health` is an unauthenticated liveness and database-connectivity
probe (added in the health-endpoint PR this runbook is stacked on). Semantics:

- Runs a Prisma `SELECT 1` raced against a **2-second timeout**, so a hung
  connection pool cannot hang the probe.
- `200` with body `{"status":"ok"}` when the probe succeeds; `503` with body
  `{"status":"unavailable"}` on failure or timeout.
- `Cache-Control: no-store` on both responses; the body carries the status
  key only — never the caught error, its message, or any DB/env detail.

**Probe configuration (recommendation).** Poll every 30 s with a client
timeout of 10 s (comfortably above the server's 2 s probe budget); mark the
instance unhealthy and alert after 3 consecutive non-200 responses. A 503
means the database is unreachable or the pool is exhausted — check
`DATABASE_URL`, database health, and connection limits before restarting the
app, since a restart does not fix a database outage.

**[PENDING — provider not confirmed]** Configure the platform's health check
to hit this path once the provider is chosen; platform-level probe settings
differ and cannot be written down before the target is confirmed.

## 4. Destructive migration sequencing

Most migrations are **additive**: they add tables or nullable columns, and a
running instance built against the older schema keeps working — Prisma simply
never reads the new column. **Destructive** migrations (dropping a column, for
example) break that symmetry and need their own deploy sequence.

**Why old instances break.** Once `DROP COLUMN` is applied, every application
instance still running code that references the dropped column fails at query
time. Prisma generates `SELECT` statements naming each field of the model
explicitly — a release that still selects a dropped column (for example, the
`ActionItem.doneAt` column removed by migration
`20261223160649_drop_plan_item_done_at`) produces queries PostgreSQL rejects
with an "unknown column" error the moment the schema changes, even though the
application code itself is otherwise fine. This is not graceful degradation:
plan reads and writes that touch the column return errors to users until every
old instance is gone.

**Compatible sequencing.** Deploy the code change *before* the migration, in
three stages:

1. **Ship the code that no longer references the column.** The new release is
   deployed and healthy first — no application code path reads or writes the
   column any more.
2. **Drain the old instances.** Wait until no instance of the previous release
   is still serving traffic. With more than one instance (or a rolling/slow
   shutdown), verify every old instance has actually exited, not merely that
   the new release is reachable — anything still running the old code will
   start erroring the moment stage 3 runs.
3. **Run the destructive migration.** Only once stage 2 is complete, apply
   `npx prisma migrate deploy` as in §2.

**Verification before stage 3:**

- `git grep -n <columnName>` over the deployed commit returns no application
  references — the engine package is database-independent and never queries
  columns directly; only `apps/web/src/lib/**` data-access code can.
- The new release passes its integration tests against a disposable
  PostgreSQL database with the column already dropped — proving the code
  works against the *post-migration* schema, not just the pre-migration one.
- `/api/health` returns 200 on every new instance for at least one probe
  interval (§3).

**Rollback asymmetry.** Rolling back *application code* does NOT restore a
dropped database column. Once the migration has run, redeploying the previous
artifact brings back code that queries a column that no longer exists — every
request touching it fails at query time. Restoring the capability requires
either:

- a **database point-in-time restore (PITR)** to the instant before the
  migration ran (§5 covers PITR requirements and restore sequencing), with
  the previous artifact redeployed against the restored database — this
  recovers the dropped data; or
- a **re-add migration** (`ALTER TABLE … ADD COLUMN <name> <type>`) to bring
  the column back structurally — but the column's *data* is permanently lost
  either way: a re-add returns an empty column, and anything the application
  still expects to read must be repopulated from another source of truth, if
  one exists.

This is why stage 2 must complete cleanly first, and why the database must run
on a provider with PITR before any destructive migration is applied in
production.

## 5. Rollback principles

1. **Redeploy the previous artifact.** Keep the immediately-previous build
   artifact (or its immutable image/commit reference) deployable at all times.
   Application-level regressions are fixed by rolling the artifact back —
   never by editing forward in a hurry.
2. **Migrations are forward-only.** Prisma migrations cannot be scripted
   backward, and `migrate deploy` never un-applies anything. For a bad
   **additive** migration: **database point-in-time restore (PITR)** —
   restore the database to the instant before the migration ran, point
   `DATABASE_URL` at the restored instance, and redeploy the previous
   artifact. The database must run on a provider/plan with PITR (or
   equivalent snapshot-and-restore) — this is a hard requirement for a
   product holding financial data, and a
   **[PENDING — provider not confirmed]** item to verify when the database
   host is chosen. For a bad **destructive** migration, application rollback
   alone is never sufficient — see §4, "Rollback asymmetry".
3. **Sequence a restore like a deploy.** After a PITR, restore order is:
   database, then previous artifact, then confirm `/api/health` returns 200
   before restoring traffic.

## 6. Operational checklist

- **Logs.** The app emits structured JSON logging: one JSON object per line
  written to **stdout** via `process.stdout.write` (nothing is written to
  stderr), parseable by any log collector. Each line carries `ts` (ISO-8601
  timestamp), `level`, `event` (a stable event name such as
  `dpdp_data_deletion_completed`), and the event's fields. The implementation
  is dependency-free (`apps/web/src/lib/logging/logger.ts`, from the P5-G
  structured-logging change).

  - **Levels and filtering.** `debug`, `info`, `warn`, `error`. The
    `LOG_LEVEL` environment variable selects the minimum emitted level
    (unset or invalid values fall back to `info`); events below it are
    suppressed. `logEvent()` emits at `info`; `logError()` emits at `error`.
  - **Errors.** `logError()` emits only `{ name, message, digest? }` from a
    caught error — never a stack trace or the raw error object. The message
    is reduced to its **first line** (library errors such as Prisma attach
    the offending query as a multi-line code frame below the summary),
    whitespace-collapsed, scrubbed through the same redaction as field
    values, then capped at **512 characters**. The `digest` field is emitted
    only when it is an opaque token — validated against
    `^[A-Za-z0-9_-]{6,64}$` (Next.js digests are hashes); anything else is
    dropped. A thrown non-`Error` value still yields a valid line as
    `name: "NonError"` with the value stringified through the same
    redaction.
  - **Redaction — denylist-driven, not exhaustive.** Field **keys** matching
    a sensitive name are dropped entirely (case-insensitive substring match:
    `password`, `token`, `url`, `cookie`, `session`, `pan`, `aadhaar`,
    `accountNumber`, `cardNumber`, `email`, `secret`, `authorization`,
    `apiKey`, `otp`, `cvv` and similar fragments). String **values** are
    scrubbed in place: any `http(s)` substring has its query string stripped
    (the path is kept — query strings are where single-use tokens live),
    embedded sensitive `key=value` / `key: value` pairs have the value
    replaced with `[redacted]` (the key is kept for classification), and
    email addresses are replaced with `[redacted]`. Redaction recurses into
    nested objects and arrays. **This is a denylist, not an allowlist:** a
    sensitive value under a key matching none of these fragments would pass
    through, so never pass raw user data as an unredacted field value, and
    review new log-calling sites against the fragment list.
  - **Request IDs.** Not implemented: the log line carries no request-ID
    field and no middleware assigns one. Correlating a user report with
    server logs is by timestamp and event name.
  - **Destination and retention.** Log shipping, destination, and retention
    are platform responsibilities, not application code.
    **[PENDING — provider not confirmed]** pin the log sink and its
    retention window once the provider is chosen.
- **Single trusted reverse proxy (IP contract).** Rate limiting keys on the
  client IP resolved by `src/lib/auth/client-ip.ts`, which assumes the web
  tier sits behind **exactly one** trusted reverse proxy that overwrites
  `x-forwarded-for` with the peer chain it saw. The resolver takes the last
  XFF entry (everything to its left is client-spoofable and ignored), falls
  back to `x-real-ip` only when the chain is absent, and degrades to a shared
  `unknown` bucket when neither is a valid IP — which tightens limits, never
  loosens them. **Consequence for operators:** adding a second proxy hop (a
  CDN in front of the platform proxy, for example) silently makes all clients
  behind the innermost hop share one rate-limit bucket. Stricter, not
  permissive — but it can lock shared users out. Do not add proxy layers
  without revisiting this contract.
- **Security headers verification.** The app sets CSP, HSTS
  (`max-age=7776000`, deliberately no `preload`/`includeSubDomains`),
  `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`,
  `Referrer-Policy: strict-origin-when-cross-origin`, and a minimal
  `Permissions-Policy` on every route from
  `src/lib/security/headers.mjs`. After any deploy, verify from outside:

  ```bash
  curl -sD - -o /dev/null https://<production-origin>/ | \
    grep -iE 'content-security-policy|strict-transport-security|x-frame-options|x-content-type-options|referrer-policy|permissions-policy'
  ```

  All six headers must appear. A missing `Strict-Transport-Security` on an
  HTTPS origin usually means a proxy is stripping application headers.
- **Backups.** The database holds user-provided financial data; automated
  encrypted backups with a tested restore path are required, not optional.
  A backup taken before a data deletion (DPDP export/deletion rights) will
  still contain the deleted user's data until it ages out — record the backup
  retention window next to the data-rights policy and honor deletion requests
  in any restore exercised afterwards. **[PENDING — provider not confirmed]**
  name the actual backup schedule, retention, encryption-at-rest, and the
  restore drill cadence once the database host is confirmed.
- **Pre-launch gates.** Before serving real users, confirm: all three
  boot-enforced variables are set to production values; the Resend sender
  domain is verified (`MAIL_PROVIDER=resend` with a real `RESEND_API_KEY`
  and `EMAIL_FROM`); `SUPPORT_CONTACT_URL` is set (it must be set before
  launch); and `/api/health` returns 200 from outside the platform.
