# Credora demo runbook

Everything you need to run the 5–7 minute interview demo. The demo account is
`demo@credora.example` and it signs in through the **ordinary login page** —
there is no demo bypass anywhere in the authentication code.

## Prerequisites

- Node.js ≥ 20
- PostgreSQL 15+ (any local instance you can throw away afterwards)
- The repo checked out

## Environment setup

Two environment variables, both read by the seeder and the dev server:

```bash
export DATABASE_URL='postgresql://postgres:<password>@localhost:5432/credora_demo'
```

Use a **disposable local database** — the seeder creates demo data and the
Playwright/E2E conventions in this repo treat only localhost databases as
disposable. Never point `DATABASE_URL` at a shared or production database.

```bash
export DEMO_PASSWORD='<choose a password at run time>'
```

Rules for `DEMO_PASSWORD`:

- Minimum 12 characters, must contain a letter and a digit (the registration
  strength schema, plus a 12-character floor, enforced by the seeder).
- **Never commit it** — not in this file, not in any config. Choose it at the
  terminal when you seed.
- **Production deployments must leave `DEMO_PASSWORD` unset.** Unset, the
  seeded demo identity carries a placeholder hash and no verified email — it
  cannot be signed into, exactly as before this feature existed.

## Mail configuration for the demo login

The demo account signs in through the **ordinary login page** — it is a real
login, not a bypass. On every sign-in attempt the auth context builds its
mail adapter **eagerly**, and anywhere other than explicit development mode
(`NODE_ENV=development`) it **fails closed**: with no provider configured,
sign-in errors out even though the demo login itself never sends an email.
So a demo served from a non-development build needs a provider configured:

```bash
export MAIL_PROVIDER='resend'
export RESEND_API_KEY='re_XXXXXXXXXXXXXXXXXXXXXXXX'   # placeholder — not a real key
export EMAIL_FROM='Credora <no-reply@credora.example>'
```

`RESEND_API_KEY` above is a **placeholder** — Resend keys look like `re_…`,
and the demo never dispatches real mail (the demo email is marked verified by
the seeder, and sign-in sends nothing). Under `npm run dev`
(`NODE_ENV=development`) the console adapter is selected instead, so none of
these variables are required there, and any fallback registration's
verification link is printed to the dev server's terminal output. Never
commit a real `RESEND_API_KEY` — keep it in the environment, not this file or
any config.

## Seed, migrate, start

```bash
npx prisma migrate deploy   # fresh schema on the disposable database
npm run prisma:seed         # creates/updates the demo data
npm run dev                 # Next.js dev server on http://localhost:3000
```

The seeder is idempotent — re-running `npm run prisma:seed` refreshes the
dataset and logs how many backdated snapshot days it (re)created. It logs the
demo email and the outcome; it never logs the password or its hash.

The seed run prints two lines, the second telling you which mode you are in:

- `Demo login ENABLED (DEMO_PASSWORD set) — sign in through the ordinary login page.`
- `Demo login disabled (DEMO_PASSWORD unset) — the demo identity is not a login.`

## The demo login

- **Email:** `demo@credora.example`
- **Password:** whatever you set as `DEMO_PASSWORD` when seeding

Sign in at `/login` like any other user. Every protection a real login gets —
Argon2id verification, rate limiting, the verified-email requirement — applies
unchanged, because this *is* a real login.

> **What the demo shows:** all data on this profile is simulated sample data.
> Every screen backed by the demo profile carries the **SIMULATED DATA**
> banner: "this is a sample profile for exploring Credora. It is not real data
> about you and was not obtained from any credit bureau." The credit score of
> **712** on the dashboard is a user-entered **sample** value — the score card
> itself says "entered by you from your credit report. Credora does not fetch
> or update this number." Nothing on the demo profile is bureau-derived, and
> Credora is not the source of the 712.

## Timed click-through journey (5–7 minutes)

Each step lists what should be on screen. All screens are served from the
ordinary app — nothing demo-specific was added to the UI except the banner
that already existed.

**0:00 — Login.** `/login`. Enter the demo email and your `DEMO_PASSWORD`.

**0:30 — Dashboard.** You land on the dashboard. Expect, top to bottom:

- the **SIMULATED DATA** banner;
- the score card showing **712 / GOOD** with the user-entered disclaimer;
- **Credora Profile Strength** (a 0–100 number from Credora's own rules —
  explicitly *not* a credit score);
- **What drives your Profile Strength** — the four factors with evidence and
  expandable rule traces (**Trace panels**: open one; each number links back
  to the rule that produced it);
- the **action plan** card, with the engine-generated step *Bring your
  utilization down* and its exact pay-down amount.

**2:00 — Accounts.** Open **Profile → accounts** via the navigation. Four
accounts: two credit cards (HDFC at low utilization, ICICI at ~85%), a home
loan, an auto loan. The ICICI card carries the profile's only two late
payments (30 and 60 days past due, months back). Banner still on top.

**3:00 — Complete an action item.** Back on the dashboard, click **Mark done**
on the plan step. Because this is the sample profile, Credora records the
action on **your own copy** — the message says so and the sample stays
unchanged. Clicking **Skip** (or re-generating) shows the other resolution.

**3:45 — Progress.** Open **Progress**. The sample profile shows its seeded
10-day snapshot timeline — actual engine results recomputed from the seeded
data for each of the previous ten UTC days. The values are essentially flat
(the sample data is static; honesty over drama) with a small variation at the
oldest day where recent enquiries fall outside the engine's window. The demo
banner explains why editing the sample creates your own fresh timeline.

**4:30 — Simulator.** Open **Simulator**. Move the utilization slider for the
ICICI card. The simulated Profile Strength movement updates live; the
disclaimer reads "simulation — not a prediction", and **nothing is saved** —
leaving the page persists no data. The banner notes the sample stays
unchanged.

**5:30 — Report check.** Open **Report check**. The advisory checker compares
entered report details against the profile; on the demo profile any check
lands on your own copy, never the sample. Banner still on top.

**6:00 — Sign out.** Sign out from the navigation.

## If the demo account is unavailable

Register a throwaway account live:

1. `/register` — enter any email and a password meeting the strength rules.
2. With `NODE_ENV=development` (the default under `npm run dev`), the mail
   adapter is the **console adapter**: the verification link is printed to the
   dev server's terminal output. Copy it, open it, sign in.
3. Enter profile data by hand on the profile pages (this path also
   demonstrates the real onboarding flow — a legitimate fallback, not a hack).

## Production note (repeat)

Production deployments leave `DEMO_PASSWORD` **unset**. The seeder then
creates the demo identity non-loginable — placeholder hash, no verified
email — which is the pre-existing, intended production behavior. This is
enforced, not just documented: with `NODE_ENV=production`, the seeder fails
closed (explicit error, non-zero exit) if `DEMO_PASSWORD` is set at all.
