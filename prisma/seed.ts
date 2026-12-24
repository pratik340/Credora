/**
 * Demo seed — clearly-labeled DEMO data only.
 * Blueprint firewall: this seeder can ONLY create profiles with
 * source: DEMO. A lint-level test asserts this file never writes
 * USER_ENTERED.
 *
 * DEMO_PASSWORD gate (demo-readiness spec): when the env var is set and
 * valid, the demo user gets a real Argon2id hash and a verified email —
 * a loginable account through the ORDINARY credentials path. No auth code
 * changes; leaving DEMO_PASSWORD unset keeps the account exactly as
 * non-loginable as before. The password (and its hash) is never logged.
 * Fail-closed: with NODE_ENV=production the seed aborts whenever
 * DEMO_PASSWORD is set at all — a loginable demo account cannot exist in
 * production, even by accident.
 *
 * Idempotent: re-running against the same database re-runs the engine on the
 * same drafts and leaves the same dataset (snapshot rows are deduped per UTC
 * day per engine version by the progress store itself).
 */
import { PrismaClient, ProfileSource } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { ENGINE_VERSION } from '@credora/engine';
import { hashPassword } from '../apps/web/src/lib/auth/password';
import { PrismaProgressStore } from '../apps/web/src/lib/progress/store';
import { buildSnapshotSummary } from '../apps/web/src/lib/progress/service';
import { bureauScoreBand } from '../apps/web/src/lib/profile/format';
import {
  DEMO_EMAIL,
  SNAPSHOT_DAYS,
  buildDemoProfileData,
  buildEnginePlan,
  assertNoDemoLoginInProduction,
  parseDemoPassword,
  seedDate,
  toEngineInputForDay,
  analyzeForDay,
  utilizationAtSeed,
} from './demo-data';

// Prisma 7: connections go through the pg driver adapter, URL from DATABASE_URL.
const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});

const PLACEHOLDER_HASH = 'DEMO-NO-LOGIN'; // demo identity is not a login

async function ensureDemoUser(password: string | null, now: Date): Promise<{ userId: string }> {
  const passwordHash = password === null ? PLACEHOLDER_HASH : await hashPassword(password);
  const emailVerifiedAt = password === null ? null : now;
  const user = await prisma.user.upsert({
    where: { email: DEMO_EMAIL },
    update: { passwordHash, emailVerifiedAt },
    create: { email: DEMO_EMAIL, passwordHash, emailVerifiedAt },
    select: { id: true },
  });
  return { userId: user.id };
}

async function main(): Promise<void> {
  const now = new Date();
  // Fail-closed BEFORE any write: an accidentally-set DEMO_PASSWORD in a
  // production environment must abort the seed (non-zero exit) rather than
  // silently create a loginable demo account there. Any value counts as set.
  const prodGate = assertNoDemoLoginInProduction(process.env.NODE_ENV, process.env.DEMO_PASSWORD);
  if (!prodGate.ok) {
    throw new Error(prodGate.message);
  }
  const gate = parseDemoPassword(process.env.DEMO_PASSWORD);
  if (!gate.ok) {
    // Fail loudly, name the variable, never echo the offending value.
    console.error(`Demo seed aborted: ${gate.message}`);
    process.exitCode = 1;
    return;
  }

  const { userId } = await ensureDemoUser(gate.password, now);

  // One live DEMO profile; re-runs reuse it (wipe-and-recreate below keeps
  // the dataset identical without churn on the profile row itself). Found
  // regardless of isCurrent: a demo-session fork (the user clicked "Mark
  // done" and got their own copy) flips the original to isCurrent=false —
  // re-seeding then RESTORES the pristine sample as the live profile instead
  // of piling up a second DEMO profile.
  const existing = await prisma.creditProfile.findFirst({
    where: { userId, source: ProfileSource.DEMO },
    orderBy: { createdAt: 'asc' },
    select: { id: true, isCurrent: true },
  });
  const data = buildDemoProfileData(now);
  let profileId: string;
  if (existing) {
    if (!existing.isCurrent) {
      await prisma.$transaction([
        prisma.creditProfile.updateMany({ where: { userId, isCurrent: true }, data: { isCurrent: false } }),
        prisma.creditProfile.update({ where: { id: existing.id }, data: { isCurrent: true } }),
      ]);
    }
    profileId = existing.id;
  } else {
    profileId = (
      await prisma.creditProfile.create({
        data: {
          userId,
          source: ProfileSource.DEMO,
          isCurrent: true,
          score: data.enteredScore,
          scoreBand: bureauScoreBand(data.enteredScore),
          isThinFile: data.isThinFile,
          monthlyIncomePaise: BigInt(data.monthlyIncomeRupees) * 100n,
        },
        select: { id: true },
      })
    ).id;
  }

  // Wipe-and-recreate the demo dataset: idempotent re-runs produce the same
  // rows. Snapshots are excluded — they go through the progress store, whose
  // one-per-UTC-day dedupe makes re-runs no-ops instead of churn.
  const oldAccountIds = (
    await prisma.account.findMany({ where: { profileId }, select: { id: true } })
  ).map((row) => row.id);
  await prisma.payment.deleteMany({ where: { accountId: { in: oldAccountIds } } });
  await prisma.account.deleteMany({ where: { profileId } });
  await prisma.enquiry.deleteMany({ where: { profileId } });
  await prisma.actionItem.deleteMany({ where: { plan: { profileId } } });
  await prisma.actionPlan.deleteMany({ where: { profileId } });

  // Accounts + payments + enquiries — the only demo dataset there is.
  await Promise.all(
    data.accounts.map(async (draft) =>
      prisma.account.create({
        data: {
          profileId,
          type: draft.type,
          lender: draft.lender,
          creditLimitPaise: draft.creditLimitRupees === null ? null : BigInt(draft.creditLimitRupees) * 100n,
          currentBalancePaise: BigInt(draft.currentBalanceRupees) * 100n,
          openedOn: seedDate(now, draft.openedOffsetDays),
          tenureMonths: draft.tenureMonths,
          monthlyEmiPaise: draft.monthlyEmiRupees === null ? null : BigInt(draft.monthlyEmiRupees) * 100n,
          status: draft.status,
          payments: {
            create: draft.payments.map((payment) => ({
              dueOn: seedDate(now, payment.dueOffsetDays),
              status: payment.status,
              daysLate: payment.daysLate ?? 0,
              amountPaise: payment.amountRupees === null ? null : BigInt(payment.amountRupees) * 100n,
              reportedOn: seedDate(now, payment.dueOffsetDays),
            })),
          },
        },
        select: { id: true },
      }),
    ),
  );
  await prisma.enquiry.createMany({
    data: data.enquiries.map((draft) => ({
      profileId,
      requestedOn: seedDate(now, draft.requestedOffsetDays),
      purpose: draft.purpose,
      lender: draft.lender,
    })),
  });

  // The plan the ENGINE generates from that data, persisted verbatim with its
  // rule links — exactly what generatePlan would persist (ruleId mapping
  // included). SUGGESTED with every item PENDING: the demo's own "Mark done"
  // click resolves the item live (on the fork, per the firewall), so both
  // item states become visible through real interactions, not fabricated rows.
  const enginePlan = buildEnginePlan(data, now);
  const traceRuleOf: Record<string, string> = {
    PAY_OVERDUE: 'ACT-001',
    REDUCE_UTILIZATION: 'ACT-002',
    AVOID_NEW_CREDIT: 'ACT-003',
  };
  const createdPlan = enginePlan.items.length
    ? await prisma.actionPlan.create({
        data: {
          profileId,
          status: 'SUGGESTED',
          engineVersion: ENGINE_VERSION,
          generatedAt: now,
          items: {
            create: enginePlan.items.map((item) => ({
              kind: item.kind,
              priority: item.priority,
              expectedImpact: item.expectedImpact,
              rationale: item.rationale,
              payDownPaise: item.payDownPaise ?? null,
              ruleId: traceRuleOf[item.kind] ?? null,
              status: 'PENDING',
            })),
          },
        },
        select: { id: true },
      })
    : null;

  // Backdated snapshots for the previous 10 UTC days: the REAL engine run on
  // data as it existed each day (same rows, the engine's own windows decide),
  // persisted through the UNCHANGED progress store so the one-per-UTC-day
  // dedupe holds. Static data means an honest flat trajectory.
  const progressStore = new PrismaProgressStore(prisma);
  let snapshotDaysSeeded = 0;
  for (let offset = SNAPSHOT_DAYS; offset >= 1; offset -= 1) {
    const asOf = seedDate(now, offset);
    const analysis = analyzeForDay(data, now, asOf);
    const util = utilizationAtSeed(data, asOf);
    const outcome = await progressStore.captureForDay(
      profileId,
      ENGINE_VERSION,
      buildSnapshotSummary(analysis, util),
      asOf,
    );
    if (outcome.created) snapshotDaysSeeded += 1;
  }

  console.log(
    `Seeded DEMO data for ${DEMO_EMAIL}: ${data.accounts.length} accounts, ` +
      `${data.enquiries.length} enquiries, ${enginePlan.items.length} engine plan item(s)` +
      `${createdPlan ? '' : ' (none)'}, ${snapshotDaysSeeded} backdated snapshot day(s).`,
  );
  console.log(
    gate.password
      ? 'Demo login ENABLED (DEMO_PASSWORD set) — sign in through the ordinary login page.'
      : 'Demo login disabled (DEMO_PASSWORD unset) — the demo identity is not a login.',
  );
}

/**
 * Exported for tests (integration suites call this directly); running the
 * file as a CLI stays the only production entry point.
 */
export const runSeed = main;

/** CLI entry: only when executed as `tsx prisma/seed.ts` (never under vitest). */
if (process.argv[1]?.endsWith('seed.ts')) {
  main()
    .catch((err) => {
      console.error(err);
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
