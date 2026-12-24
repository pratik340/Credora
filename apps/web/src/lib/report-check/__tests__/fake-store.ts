import type { ProfileBasics } from '../../profile/types';
import type { InMemoryProfileStore } from '../../profile/__tests__/fake-store';
import type { StoredReportCheckPayload, StoredReportCheckRecord } from '../types';
import type { ReportCheckStore } from '../store';

/**
 * In-memory ReportCheckStore mirroring the PrismaReportCheckStore's
 * semantics: findings-only persistence with latest-1 retention BY CHECK
 * TIME — the row with the greatest checkedAt survives (greatest id breaks
 * ties), so a late-arriving older check never replaces a newer one — and
 * forkAndCreate forking the profile tree via the profile fake and attaching
 * the findings to the FORK — never the original (mirroring
 * forkProfileTreeTx's same-transaction behavior).
 */
export class InMemoryReportCheckStore implements ReportCheckStore {
  checks = new Map<string, StoredReportCheckRecord>();
  private nextId = 1;

  constructor(private readonly profiles: InMemoryProfileStore) {}

  private id(): string {
    return `check_row_${this.nextId++}`;
  }

  async findLatest(profileId: string): Promise<StoredReportCheckRecord | null> {
    return this.latestCheck(profileId) ?? null;
  }

  async create(profileId: string, payload: StoredReportCheckPayload, checkedAt: Date): Promise<string> {
    const id = this.id();
    this.checks.set(id, { id, profileId, checkedAt, payload });
    // Latest-1 retention BY CHECK TIME, mirroring the Prisma store: the row
    // with the greatest checkedAt survives (greatest id breaks ties) — a
    // late write with an older checkedAt commits but does not survive.
    const survivor = this.latestCheck(profileId);
    for (const [key, check] of this.checks) {
      if (check.profileId === profileId && key !== survivor?.id) this.checks.delete(key);
    }
    return id;
  }

  /** Greatest checkedAt for the profile; greatest id breaks equal-timestamp ties. */
  private latestCheck(profileId: string): StoredReportCheckRecord | undefined {
    return [...this.checks.values()]
      .filter((check) => check.profileId === profileId)
      .sort((a, b) => b.checkedAt.getTime() - a.checkedAt.getTime() || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))[0];
  }

  async forkAndCreate(
    profileId: string,
    payload: StoredReportCheckPayload,
    checkedAt: Date,
  ): Promise<{ forkId: string; checkId: string }> {
    const profile = await this.profiles.findProfile(profileId);
    if (!profile) throw new Error('Profile to fork not found');
    const basics: ProfileBasics = {
      score: profile.score,
      isThinFile: profile.isThinFile,
      monthlyIncomePaise: profile.monthlyIncomePaise,
    };
    const forkId = await this.profiles.forkProfileTree(profileId, basics);
    const checkId = await this.create(forkId, payload, checkedAt);
    return { forkId, checkId };
  }
}
