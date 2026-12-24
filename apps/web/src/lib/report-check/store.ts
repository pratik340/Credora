import { Prisma } from '@prisma/client';
import type { PrismaClient } from '@prisma/client';
import { forkProfileTreeTx } from '../profile/profile-db';
import { traceEntriesToJson } from '../json';
import type { StoredReportCheckPayload, StoredReportCheckRecord } from './types';

/**
 * Persistence boundary for the P4 report-check flows.
 *
 * The service layer depends on this interface only; tests run against an
 * in-memory implementation, and the Prisma implementation below maps rows
 * onto the plain types in ./types.ts.
 *
 * Retention contract (locked decision A3): there is no API here that stores
 * anything but the findings payload — no raw report text, no upload contents.
 * On a DEMO profile the forkAndCreate path is the ONLY write: the fork starts
 * a fresh timeline, and snapshots/report checks are never copied onto it
 * (locked decision A4) because forkProfileTreeTx does not copy them.
 */
export interface ReportCheckStore {
  /** The profile's most recent check, any age. */
  findLatest(profileId: string): Promise<StoredReportCheckRecord | null>;
  /**
   * Persist one findings payload on a USER_ENTERED profile. Latest-1
   * retention by check time: inside the same transaction the row with the
   * GREATEST checkedAt survives (greatest id breaks ties), so a late
   * write with an older checkedAt commits but never replaces a newer
   * assessment. Exactly one row survives.
   */
  create(profileId: string, payload: StoredReportCheckPayload, checkedAt: Date): Promise<string>;
  /**
   * DEMO-firewall write: fork the profile tree and attach the findings to the
   * fork in ONE transaction. The DEMO original's content is never touched.
   */
  forkAndCreate(
    profileId: string,
    payload: StoredReportCheckPayload,
    checkedAt: Date,
  ): Promise<{ forkId: string; checkId: string }>;
}

/** The exact JSON image persisted in ReportCheck.findingsJson — nothing more. */
const payloadToPrisma = (payload: StoredReportCheckPayload): Prisma.InputJsonValue => ({
  engineVersion: payload.engineVersion,
  findings: payload.findings.map((finding) => ({
    rule: finding.rule,
    kind: finding.kind,
    category: finding.category,
    severity: finding.severity,
    message: finding.message,
    locator: {
      section: finding.locator.section,
      ...(finding.locator.accountId === undefined ? {} : { accountId: finding.locator.accountId }),
      ...(finding.locator.relatedAccountIds === undefined
        ? {}
        : { relatedAccountIds: [...finding.locator.relatedAccountIds] }),
      ...(finding.locator.paymentDueOn === undefined ? {} : { paymentDueOn: finding.locator.paymentDueOn }),
      ...(finding.locator.field === undefined ? {} : { field: finding.locator.field }),
    },
    context: { ...finding.context },
  })),
  trace: traceEntriesToJson(payload.trace),
});

/**
 * Read-side validation of the Json column. Throws (never returns a
 * best-effort guess) when the stored shape is unrecognized — a corrupted or
 * foreign row surfaces as an error state, not as silently missing findings.
 */
export function parseStoredPayload(raw: Prisma.JsonValue): StoredReportCheckPayload {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error('Stored report-check payload has an unrecognized shape');
  }
  const record = raw as Record<string, unknown>;
  const { engineVersion, findings, trace } = record;
  if (typeof engineVersion !== 'string' || !Array.isArray(findings) || !Array.isArray(trace)) {
    throw new Error('Stored report-check payload has an unrecognized shape');
  }
  return {
    engineVersion,
    findings: findings.map(parseStoredFinding),
    trace: trace as StoredReportCheckPayload['trace'],
  };
}

function parseStoredFinding(raw: unknown): StoredReportCheckPayload['findings'][number] {
  if (typeof raw !== 'object' || raw === null) {
    throw new Error('Stored report-check finding has an unrecognized shape');
  }
  const finding = raw as Record<string, unknown>;
  const { rule, kind, category, severity, message, locator, context } = finding;
  if (
    typeof rule !== 'string' ||
    typeof kind !== 'string' ||
    typeof category !== 'string' ||
    typeof severity !== 'string' ||
    typeof message !== 'string' ||
    typeof locator !== 'object' ||
    locator === null ||
    typeof context !== 'object' ||
    context === null
  ) {
    throw new Error('Stored report-check finding has an unrecognized shape');
  }
  const section = (locator as Record<string, unknown>).section;
  if (typeof section !== 'string') {
    throw new Error('Stored report-check finding has an unrecognized locator');
  }
  return {
    rule,
    kind,
    category,
    severity,
    message,
    locator: locator as StoredReportCheckPayload['findings'][number]['locator'],
    context: context as StoredReportCheckPayload['findings'][number]['context'],
  };
}

/**
 * Latest-1 retention, ordered by CHECK TIME: keep the row with the GREATEST
 * checkedAt for this profile; when two rows share a checkedAt, the GREATEST
 * id (the unique primary key) wins — a deterministic, stable tie-break.
 * A delayed write carrying an OLDER checkedAt therefore still commits, but
 * is itself pruned: it never replaces a newer assessment already on file.
 *
 * The survivor is selected INSIDE the caller's transaction — the insert is
 * visible to the pruner's own read, and the per-profile row lock (below)
 * guarantees no same-profile writer can commit between this read and the
 * deleteMany, so the read/delete pair cannot straddle a competing write.
 */
async function pruneOlderChecksTx(tx: Prisma.TransactionClient, profileId: string): Promise<unknown> {
  const survivor = await tx.reportCheck.findFirst({
    where: { profileId },
    orderBy: [{ checkedAt: 'desc' }, { id: 'desc' }],
    select: { id: true },
  });
  if (!survivor) return { count: 0 };
  return tx.reportCheck.deleteMany({ where: { profileId, id: { not: survivor.id } } });
}

/**
 * Per-profile serialization for the insert-and-prune pair. The pruner's
 * deleteMany must observe every concurrently committed check for the profile,
 * or two interleaved transactions could each prune the other's row and leave
 * ZERO rows — silently losing findings. Locking the profile row for the life
 * of the transaction serializes same-profile writes (READ COMMITTED: a
 * second writer blocks on the lock, then its prune sees the first writer's
 * committed insert); different profiles lock different rows and never
 * interfere. Matches the rotateVerificationToken precedent in auth-db.ts —
 * parameterized tagged-template SQL only, the id never enters the query text.
 */
async function lockProfileRowTx(tx: Prisma.TransactionClient, profileId: string): Promise<void> {
  await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "CreditProfile" WHERE id = ${profileId} FOR UPDATE`;
}

export class PrismaReportCheckStore implements ReportCheckStore {
  constructor(private readonly prisma: PrismaClient) {}

  async findLatest(profileId: string): Promise<StoredReportCheckRecord | null> {
    const check = await this.prisma.reportCheck.findFirst({
      where: { profileId },
      orderBy: { checkedAt: 'desc' },
    });
    if (!check) return null;
    return {
      id: check.id,
      profileId: check.profileId,
      checkedAt: check.checkedAt,
      payload: parseStoredPayload(check.findingsJson),
    };
  }

  async create(profileId: string, payload: StoredReportCheckPayload, checkedAt: Date): Promise<string> {
    // Lock, insert, prune in ONE transaction: a partial state (new check
    // plus stale history) is impossible — either both land or neither does.
    // The profile-row lock serializes concurrent same-profile writes so the
    // pruner can never miss a check that lands between insert and prune.
    return this.prisma.$transaction(async (tx) => {
      await lockProfileRowTx(tx, profileId);
      const created = await tx.reportCheck.create({
        data: { profileId, checkedAt, findingsJson: payloadToPrisma(payload) },
        select: { id: true },
      });
      // The pruner re-selects the survivor by (checkedAt, id) — the fresh
      // insert wins only when its checkedAt is the greatest.
      await pruneOlderChecksTx(tx, profileId);
      return created.id;
    });
  }

  async forkAndCreate(
    profileId: string,
    payload: StoredReportCheckPayload,
    checkedAt: Date,
  ): Promise<{ forkId: string; checkId: string }> {
    return this.prisma.$transaction(async (tx) => {
      const { forkId } = await forkProfileTreeTx(tx, profileId, null, null);
      const created = await tx.reportCheck.create({
        data: { profileId: forkId, checkedAt, findingsJson: payloadToPrisma(payload) },
        select: { id: true },
      });
      // A fork starts a fresh timeline (locked decision A4), so the pruner
      // has nothing to delete today — keeping the call makes the latest-1
      // (greatest-checkedAt) invariant structural on every insert path. Same
      // for the profile-row lock: the fork has no concurrent writers today,
      // and the lock keeps that true by construction rather than by convention.
      await lockProfileRowTx(tx, forkId);
      await pruneOlderChecksTx(tx, forkId);
      return { forkId, checkId: created.id };
    });
  }
}
