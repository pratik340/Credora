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
    profile.isThinFile = basics.isThinFile;
    profile.monthlyIncomePaise = basics.monthlyIncomePaise;
  }

  async forkProfileTree(profileId: string, basics: ProfileBasics): Promise<string> {
    // One atomic pass: everything validates, then all mutations apply —
    // matching the transaction rollback contract of the Prisma store.
    const original = this.profiles.get(profileId);
    if (!original) throw new Error('Profile to fork not found');
    const snapshot = JSON.parse(JSON.stringify(original, (_, value) => (typeof value === 'bigint' ? value.toString() : value))) as ProfileRow;

    original.isCurrent = false;
    const id = this.id();
    this.profiles.set(id, {
      ...snapshot,
      id,
      source: 'USER_ENTERED',
      isCurrent: true,
      score: basics.score,
      isThinFile: basics.isThinFile,
      monthlyIncomePaise: basics.monthlyIncomePaise,
      createdAt: new Date(),
      accounts: original.accounts.map((account) => ({
        ...account,
        profileId: id,
        id: this.id(),
        payments: account.payments.map((payment) => ({ ...payment, accountId: this.id(), id: this.id() })),
      })),
      enquiries: original.enquiries.map((enquiry) => ({
        ...enquiry,
        profileId: id,
        id: this.id(),
      })),
    });
    return id;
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
        account.payments.push({ id: this.id(), accountId, reportedOn: null, ...data });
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
