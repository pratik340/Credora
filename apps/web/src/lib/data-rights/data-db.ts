import type { PrismaClient } from '@prisma/client';
import { exportUserSelect, type ExportUserRow } from './export-shape';

/**
 * Persistence boundary for the DPDP data-rights flows. Like the auth and
 * profile modules: the service depends on this interface, tests run against
 * fakes or a real PostgreSQL (integration suite), and Prisma stays here.
 */

/** Rows removed per table — used for the non-identifying completion log. */
export interface DeletionCounts {
  payments: number;
  actionItems: number;
  accounts: number;
  actionPlans: number;
  enquiries: number;
  snapshots: number;
  reportChecks: number;
  profiles: number;
  tokens: number;
  consents: number;
}

export interface DataRightsDb {
  /** Stored password hash for re-authentication before deletion, or null. */
  getPasswordHash(userId: string): Promise<string | null>;

  /** The user's full record tree for the export, or null if unknown. */
  exportUserData(userId: string): Promise<ExportUserRow | null>;

  /**
   * Delete EVERY row belonging to the user in ONE transaction, walking the
   * ON DELETE RESTRICT foreign-key graph child-first:
   *   Payment ← Account ← CreditProfile ← User
   *   Enquiry, ProfileSnapshot, ReportCheck ← CreditProfile
   *   ActionItem ← ActionPlan ← CreditProfile
   *   AuthToken, ConsentRecord ← User
   * The DATA_DELETION ConsentRecord is created inside the same transaction
   * and removed with the user — see the module-level note in service.ts for
   * the consent-record vs zero-residual-data resolution.
   */
  deleteUserTree(userId: string, now: Date): Promise<DeletionCounts>;
}

export class PrismaDataRightsDb implements DataRightsDb {
  /**
   * Test-only failure seam (real-PostgreSQL integration tests): when set,
   * the next deletion throws INSIDE the transaction — after every child row
   * is gone, before the user row is — proving the rollback restores the
   * whole tree. Production never passes this.
   */
  constructor(
    private readonly prisma: PrismaClient,
    private readonly testFailBeforeUserDelete: boolean = false,
  ) {}

  async getPasswordHash(userId: string): Promise<string | null> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { passwordHash: true },
    });
    return user?.passwordHash ?? null;
  }

  async exportUserData(userId: string): Promise<ExportUserRow | null> {
    // Scoped to the authenticated user's id — no client-supplied identifier
    // participates, so another user's data is unreachable by construction.
    return this.prisma.user.findUnique({
      where: { id: userId },
      select: exportUserSelect,
    });
  }

  async deleteUserTree(userId: string, now: Date): Promise<DeletionCounts> {
    return this.prisma.$transaction(async (tx) => {
      // Consent-state change for this flow (PR-C can surface DATA_DELETION
      // in the consent UX): granted at the moment deletion succeeds. It is
      // removed below with the user — persisting it would keep a row linked
      // to a data principal who exercised erasure.
      await tx.consentRecord.create({
        data: { userId, kind: 'DATA_DELETION', grantedAt: now },
      });

      // Child-first order across the RESTRICT graph. Every filter derives
      // from userId via relation traversal — a cross-user row is unreachable.
      const payments = await tx.payment.deleteMany({
        where: { account: { profile: { userId } } },
      });
      const actionItems = await tx.actionItem.deleteMany({
        where: { plan: { profile: { userId } } },
      });
      const accounts = await tx.account.deleteMany({
        where: { profile: { userId } },
      });
      const actionPlans = await tx.actionPlan.deleteMany({
        where: { profile: { userId } },
      });
      const enquiries = await tx.enquiry.deleteMany({
        where: { profile: { userId } },
      });
      const snapshots = await tx.profileSnapshot.deleteMany({
        where: { profile: { userId } },
      });
      const reportChecks = await tx.reportCheck.deleteMany({
        where: { profile: { userId } },
      });
      const profiles = await tx.creditProfile.deleteMany({
        where: { userId },
      });
      const tokens = await tx.authToken.deleteMany({
        where: { userId },
      });
      const consents = await tx.consentRecord.deleteMany({
        where: { userId },
      });

      if (this.testFailBeforeUserDelete) {
        throw new Error('injected mid-transaction failure (test seam)');
      }

      await tx.user.delete({ where: { id: userId } });

      return {
        payments: payments.count,
        actionItems: actionItems.count,
        accounts: accounts.count,
        actionPlans: actionPlans.count,
        enquiries: enquiries.count,
        snapshots: snapshots.count,
        reportChecks: reportChecks.count,
        profiles: profiles.count,
        tokens: tokens.count,
        consents: consents.count,
      };
    });
  }
}
