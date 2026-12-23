import type { ProfileBasics } from '../../profile/types';
import type { InMemoryProfileStore } from '../../profile/__tests__/fake-store';
import type { StoredReportCheckPayload, StoredReportCheckRecord } from '../types';
import type { ReportCheckStore } from '../store';

/**
 * In-memory ReportCheckStore mirroring the PrismaReportCheckStore's
 * semantics: findings-only persistence with latest-1 retention (the fresh
 * check is the profile's ONLY check), and forkAndCreate forking the profile
 * tree via the profile fake and attaching the findings to the FORK — never
 * the original (mirroring forkProfileTreeTx's same-transaction behavior).
 */
export class InMemoryReportCheckStore implements ReportCheckStore {
  checks = new Map<string, StoredReportCheckRecord>();
  private nextId = 1;

  constructor(private readonly profiles: InMemoryProfileStore) {}

  private id(): string {
    return `check_row_${this.nextId++}`;
  }

  async findLatest(profileId: string): Promise<StoredReportCheckRecord | null> {
    return (
      [...this.checks.values()]
        .filter((check) => check.profileId === profileId)
        .sort((a, b) => b.checkedAt.getTime() - a.checkedAt.getTime())[0] ?? null
    );
  }

  async create(profileId: string, payload: StoredReportCheckPayload, checkedAt: Date): Promise<string> {
    const id = this.id();
    this.checks.set(id, { id, profileId, checkedAt, payload });
    // Latest-1 retention, mirroring the Prisma store: the fresh check is
    // the profile's only check — older rows are dropped.
    for (const [key, check] of this.checks) {
      if (key !== id && check.profileId === profileId) this.checks.delete(key);
    }
    return id;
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
