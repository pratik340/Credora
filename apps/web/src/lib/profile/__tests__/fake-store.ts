import type { ProfileBasics, ProfileRow } from '../types';
import type { NewAccount, NewEnquiry, NewPayment, ProfileStore } from '../profile-db';

/**
 * In-memory ProfileStore mirroring the Prisma implementation's semantics:
 * forkProfileTree copies the whole tree and flips only the original's
 * isCurrent pointer, atomically (validation before any mutation).
 */
export class InMemoryProfileStore implements ProfileStore {
  profiles = new Map<string, ProfileRow>();
  private nextId = 1;

  private id(): string {
    return `row_${this.nextId++}`;
  }

  async findCurrentProfile(userId: string): Promise<ProfileRow | null> {
    return (
      [...this.profiles.values()]
        .filter((profile) => profile.userId === userId && profile.isCurrent)
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0] ?? null
    );
  }

  async findProfile(profileId: string): Promise<ProfileRow | null> {
    return this.profiles.get(profileId) ?? null;
  }

  async findAccountOwner(accountId: string): Promise<{ profileId: string; userId: string } | null> {
    for (const profile of this.profiles.values()) {
      const account = profile.accounts.find((candidate) => candidate.id === accountId);
      if (account) return { profileId: profile.id, userId: profile.userId };
    }
    return null;
  }

  async createProfile(userId: string, basics: ProfileBasics): Promise<string> {
    for (const profile of this.profiles.values()) {
      if (profile.userId === userId) profile.isCurrent = false;
    }
    const id = this.id();
    this.profiles.set(id, {
      id,
      userId,
      source: 'USER_ENTERED',
      isCurrent: true,
      score: basics.score,
      scoreBand: basics.score === null ? null : basics.score >= 750 ? 'EXCELLENT' : basics.score >= 700 ? 'GOOD' : basics.score >= 650 ? 'FAIR' : basics.score >= 550 ? 'POOR' : 'BAD',
      isThinFile: basics.isThinFile,
      monthlyIncomePaise: basics.monthlyIncomePaise,
      createdAt: new Date(),
      accounts: [],
      enquiries: [],
    });
    return id;
  }

  async updateProfileBasics(profileId: string, basics: ProfileBasics): Promise<void> {
    const profile = this.profiles.get(profileId);
    if (!profile) throw new Error('Profile not found');
    profile.score = basics.score;
    profile.scoreBand = this.bandOf(basics.score);
    profile.isThinFile = basics.isThinFile;
    profile.monthlyIncomePaise = basics.monthlyIncomePaise;
  }

  private bandOf(score: number | null): ProfileRow['scoreBand'] {
    if (score === null) return null;
    return score >= 750 ? 'EXCELLENT' : score >= 700 ? 'GOOD' : score >= 650 ? 'FAIR' : score >= 550 ? 'POOR' : 'BAD';
  }

  async forkProfileTree(profileId: string, basics: ProfileBasics): Promise<string> {
    return this.fork(profileId, basics, null);
  }

  async forkAndAddAccount(profileId: string, data: NewAccount): Promise<string> {
    return this.fork(profileId, null, { kind: 'account', data });
  }

  async forkAndAddEnquiry(profileId: string, data: NewEnquiry): Promise<string> {
    return this.fork(profileId, null, { kind: 'enquiry', data });
  }

  async forkAndAddPayment(accountId: string, data: NewPayment): Promise<string> {
    const owner = await this.findAccountOwner(accountId);
    if (!owner) throw new Error('Account to fork a payment for not found');
    return this.fork(owner.profileId, null, { kind: 'payment', accountId, data });
  }

  /**
   * The one fork implementation, mirroring the Prisma store's transactional
   * contract: everything validates before any mutation; the original's
   * CONTENT is never touched (only its isCurrent pointer); `basics === null`
   * carries the original's own basics unchanged; the attached record is
   * created on the fork in the same pass (a payment rides on its account's
   * copy). structuredClone preserves BigInt paise and Dates exactly — never a
   * JSON round-trip, which would silently stringify money.
   */
  private async fork(
    profileId: string,
    basics: ProfileBasics | null,
    attachment:
      | { kind: 'account'; data: NewAccount }
      | { kind: 'enquiry'; data: NewEnquiry }
      | { kind: 'payment'; accountId: string; data: NewPayment }
      | null,
  ): Promise<string> {
    const original = this.profiles.get(profileId);
    if (!original) throw new Error('Profile to fork not found');
    if (attachment?.kind === 'payment' && !original.accounts.some((a) => a.id === attachment.accountId)) {
      throw new Error('Account not found');
    }

    const forkId = this.id();
    const forkRow: ProfileRow = { ...structuredClone(original), id: forkId, createdAt: new Date() };
    forkRow.source = 'USER_ENTERED';
    forkRow.isCurrent = true;
    forkRow.score = basics === null ? original.score : basics.score;
    forkRow.scoreBand = basics === null ? original.scoreBand : this.bandOf(basics.score);
    forkRow.isThinFile = basics === null ? original.isThinFile : basics.isThinFile;
    forkRow.monthlyIncomePaise = basics === null ? original.monthlyIncomePaise : basics.monthlyIncomePaise;
    forkRow.accounts = original.accounts.map((account) => {
      const accountId = this.id();
      return {
        ...account,
        profileId: forkId,
        id: accountId,
        payments: account.payments.map((payment) => ({ ...payment, accountId, id: this.id() })),
      };
    });
    forkRow.enquiries = original.enquiries.map((enquiry) => ({ ...enquiry, profileId: forkId, id: this.id() }));

    if (attachment?.kind === 'account') {
      forkRow.accounts.push({ id: this.id(), profileId: forkId, statusChangedOn: null, ...attachment.data, payments: [] });
    }
    if (attachment?.kind === 'enquiry') {
      forkRow.enquiries.push({ id: this.id(), profileId: forkId, ...attachment.data });
    }
    if (attachment?.kind === 'payment') {
      const index = original.accounts.findIndex((a) => a.id === attachment.accountId);
      const copied = forkRow.accounts[index];
      if (!copied) throw new Error('Account not found');
      copied.payments.push({ id: this.id(), accountId: copied.id, reportedOn: null, resolvedAt: null, ...attachment.data });
    }

    original.isCurrent = false;
    this.profiles.set(forkId, forkRow);
    return forkId;
  }

  async addAccount(profileId: string, data: NewAccount): Promise<void> {
    const profile = this.profiles.get(profileId);
    if (!profile) throw new Error('Profile not found');
    profile.accounts.push({ id: this.id(), profileId, statusChangedOn: null, ...data, payments: [] });
  }

  async addPayment(accountId: string, data: NewPayment): Promise<void> {
    for (const profile of this.profiles.values()) {
      const account = profile.accounts.find((candidate) => candidate.id === accountId);
      if (account) {
        account.payments.push({ id: this.id(), accountId, reportedOn: null, resolvedAt: null, ...data });
        return;
      }
    }
    throw new Error('Account not found');
  }

  async addEnquiry(profileId: string, data: NewEnquiry): Promise<void> {
    const profile = this.profiles.get(profileId);
    if (!profile) throw new Error('Profile not found');
    profile.enquiries.push({ id: this.id(), profileId, ...data });
  }
}
