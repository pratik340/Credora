import { Prisma, ProfileSource as PrismaProfileSource, ScoreBand as PrismaScoreBand } from '@prisma/client';
import type { PrismaClient } from '@prisma/client';
import { bureauScoreBand } from './format';
import type {
  AccountRow,
  EnquiryRow,
  PaymentRow,
  ProfileRow,
  ProfileSource,
  ProfileBasics,
  ScoreBand,
} from './types';

/**
 * Persistence boundary for the P2 profile flows.
 *
 * The service layer depends on this interface only; tests run against an
 * in-memory implementation (mirroring the auth module's pattern), and the
 * Prisma implementation below maps generated rows onto the plain types in
 * ./types.ts so nothing downstream imports @prisma/client.
 */

export interface ProfileStore {
  /** The user's live profile (isCurrent) with accounts, payments and enquiries. */
  findCurrentProfile(userId: string): Promise<ProfileRow | null>;
  /** Any profile row with its relations; ownership is re-derived in the service. */
  findProfile(profileId: string): Promise<ProfileRow | null>;
  /** Owner + status of one account, for re-deriving authorization on entry. */
  findAccountOwner(accountId: string): Promise<{ profileId: string; userId: string } | null>;
  createProfile(userId: string, basics: ProfileBasics): Promise<string>;
  /** In-place basics update on a USER_ENTERED profile. */
  updateProfileBasics(profileId: string, basics: ProfileBasics): Promise<void>;
  /**
   * Demo-edit fork (locked decision): copy the whole profile tree as a new
   * USER_ENTERED current profile with `basics` applied, and mark the original
   * no longer current. One transaction — the original's CONTENT (source, score,
   * accounts, payments, enquiries) is never modified; only its isCurrent
   * pointer flips so exactly one live profile exists.
   */
  forkProfileTree(profileId: string, basics: ProfileBasics): Promise<string>;
  addAccount(profileId: string, data: NewAccount): Promise<void>;
  addPayment(accountId: string, data: NewPayment): Promise<void>;
  addEnquiry(profileId: string, data: NewEnquiry): Promise<void>;
}

export interface NewAccount {
  type: AccountRow['type'];
  lender: string | null;
  creditLimitPaise: bigint | null;
  currentBalancePaise: bigint;
  openedOn: Date | null;
  tenureMonths: number | null;
  monthlyEmiPaise: bigint | null;
  status: AccountRow['status'];
}

export interface NewPayment {
  dueOn: Date;
  status: PaymentRow['status'];
  daysLate: number;
  amountPaise: bigint | null;
}

export interface NewEnquiry {
  requestedOn: Date;
  purpose: EnquiryRow['purpose'];
  lender: string | null;
}

const profileInclude = {
  accounts: { include: { payments: true }, orderBy: { id: 'asc' as const } },
  enquiries: { orderBy: { id: 'asc' as const } },
} satisfies Prisma.CreditProfileInclude;

type PrismaProfileWithRelations = Prisma.CreditProfileGetPayload<{ include: typeof profileInclude }>;

function toScoreBand(band: PrismaScoreBand): ScoreBand {
  return band as ScoreBand;
}

function toProfileSource(source: PrismaProfileSource): ProfileSource {
  return source as ProfileSource;
}

function mapAccount(account: PrismaProfileWithRelations['accounts'][number]): AccountRow {
  const payments: PaymentRow[] = account.payments.map((payment) => ({
    id: payment.id,
    accountId: payment.accountId,
    dueOn: payment.dueOn,
    status: payment.status,
    daysLate: payment.daysLate,
    amountPaise: payment.amountPaise,
    reportedOn: payment.reportedOn,
  }));
  return {
    id: account.id,
    profileId: account.profileId,
    type: account.type,
    lender: account.lender,
    creditLimitPaise: account.creditLimitPaise,
    currentBalancePaise: account.currentBalancePaise,
    openedOn: account.openedOn,
    tenureMonths: account.tenureMonths,
    monthlyEmiPaise: account.monthlyEmiPaise,
    status: account.status,
    statusChangedOn: account.statusChangedOn,
    payments,
  };
}

function mapProfile(profile: PrismaProfileWithRelations): ProfileRow {
  return {
    id: profile.id,
    userId: profile.userId,
    source: toProfileSource(profile.source),
    isCurrent: profile.isCurrent,
    score: profile.score,
    scoreBand: profile.scoreBand ? toScoreBand(profile.scoreBand) : null,
    isThinFile: profile.isThinFile,
    monthlyIncomePaise: profile.monthlyIncomePaise,
    createdAt: profile.createdAt,
    accounts: profile.accounts.map(mapAccount),
    enquiries: profile.enquiries.map((enquiry) => ({
      id: enquiry.id,
      profileId: enquiry.profileId,
      requestedOn: enquiry.requestedOn,
      purpose: enquiry.purpose,
      lender: enquiry.lender,
    })),
  };
}

function basicsToPrisma(basics: ProfileBasics): {
  score: number | null;
  scoreBand: PrismaScoreBand | null;
  isThinFile: boolean;
  monthlyIncomePaise: bigint | null;
} {
  return {
    score: basics.score,
    // The stored band is a pure function of the entered score — recomputed on
    // every write so it can never drift from it.
    scoreBand: basics.score === null ? null : toScoreBand(bureauScoreBand(basics.score)),
    isThinFile: basics.isThinFile,
    monthlyIncomePaise: basics.monthlyIncomePaise,
  };
}

export class PrismaProfileStore implements ProfileStore {
  constructor(private readonly prisma: PrismaClient) {}

  async findCurrentProfile(userId: string): Promise<ProfileRow | null> {
    const profile = await this.prisma.creditProfile.findFirst({
      where: { userId, isCurrent: true },
      include: profileInclude,
      orderBy: { createdAt: 'desc' },
    });
    return profile ? mapProfile(profile) : null;
  }

  async findProfile(profileId: string): Promise<ProfileRow | null> {
    const profile = await this.prisma.creditProfile.findUnique({
      where: { id: profileId },
      include: profileInclude,
    });
    return profile ? mapProfile(profile) : null;
  }

  async findAccountOwner(accountId: string): Promise<{ profileId: string; userId: string } | null> {
    const account = await this.prisma.account.findUnique({
      where: { id: accountId },
      select: { profileId: true, profile: { select: { userId: true } } },
    });
    return account ? { profileId: account.profileId, userId: account.profile.userId } : null;
  }

  async createProfile(userId: string, basics: ProfileBasics): Promise<string> {
    // A new profile becomes the live one; earlier profiles stay as history.
    await this.prisma.creditProfile.updateMany({ where: { userId, isCurrent: true }, data: { isCurrent: false } });
    const created = await this.prisma.creditProfile.create({
      data: { userId, source: 'USER_ENTERED', isCurrent: true, ...basicsToPrisma(basics) },
    });
    return created.id;
  }

  async updateProfileBasics(profileId: string, basics: ProfileBasics): Promise<void> {
    await this.prisma.creditProfile.update({ where: { id: profileId }, data: basicsToPrisma(basics) });
  }

  async forkProfileTree(profileId: string, basics: ProfileBasics): Promise<string> {
    const [fork] = await this.prisma.$transaction(async (tx) => {
      const original = await tx.creditProfile.findUnique({
        where: { id: profileId },
        include: profileInclude,
      });
      if (!original) throw new Error('Profile to fork not found');

      // Pointer only: the DEMO original's content is never modified.
      await tx.creditProfile.update({ where: { id: profileId }, data: { isCurrent: false } });

      const forked = await tx.creditProfile.create({
        data: {
          userId: original.userId,
          source: 'USER_ENTERED',
          isCurrent: true,
          ...basicsToPrisma(basics),
          accounts: {
            create: original.accounts.map((account) => ({
              type: account.type,
              lender: account.lender,
              creditLimitPaise: account.creditLimitPaise,
              currentBalancePaise: account.currentBalancePaise,
              openedOn: account.openedOn,
              tenureMonths: account.tenureMonths,
              monthlyEmiPaise: account.monthlyEmiPaise,
              status: account.status,
              statusChangedOn: account.statusChangedOn,
              payments: {
                create: account.payments.map((payment) => ({
                  dueOn: payment.dueOn,
                  status: payment.status,
                  daysLate: payment.daysLate,
                  amountPaise: payment.amountPaise,
                  reportedOn: payment.reportedOn,
                })),
              },
            })),
          },
          enquiries: {
            create: original.enquiries.map((enquiry) => ({
              requestedOn: enquiry.requestedOn,
              purpose: enquiry.purpose,
              lender: enquiry.lender,
            })),
          },
        },
      });
      return [forked.id] as const;
    });
    return fork;
  }

  async addAccount(profileId: string, data: NewAccount): Promise<void> {
    await this.prisma.account.create({ data: { profileId, ...data } });
  }

  async addPayment(accountId: string, data: NewPayment): Promise<void> {
    await this.prisma.payment.create({ data: { accountId, ...data } });
  }

  async addEnquiry(profileId: string, data: NewEnquiry): Promise<void> {
    await this.prisma.enquiry.create({ data: { profileId, ...data } });
  }
}
