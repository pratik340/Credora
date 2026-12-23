import type { Prisma } from '@prisma/client';

/**
 * Data-export shape (DPDP access right): a JSON-safe projection of exactly
 * one user's own records. Pure functions only — Prisma rows in, plain
 * serializable values out.
 *
 * Money contract (blueprint §7): BigInt paise NEVER reaches
 * JSON.stringify — every paise amount travels as a base-10 string at this
 * boundary. Password hashes, session versions, and auth tokens are
 * deliberately excluded: an export is the user's credit data, never
 * credentials.
 */

export const exportUserSelect = {
  email: true,
  phone: true,
  createdAt: true,
  emailVerifiedAt: true,
  consents: {
    orderBy: { grantedAt: 'asc' },
    // Consent trail only — the DATA_DELETION record is included with its
    // kind and timestamps; no credential or token material exists here.
    select: {
      kind: true,
      grantedAt: true,
      revokedAt: true,
    },
  },
  profiles: {
    orderBy: { createdAt: 'asc' },
    select: {
      id: true,
      source: true,
      isCurrent: true,
      score: true,
      scoreBand: true,
      isThinFile: true,
      monthlyIncomePaise: true,
      createdAt: true,
      accounts: {
        orderBy: { id: 'asc' },
        select: {
          id: true,
          type: true,
          lender: true,
          creditLimitPaise: true,
          currentBalancePaise: true,
          openedOn: true,
          tenureMonths: true,
          monthlyEmiPaise: true,
          status: true,
          statusChangedOn: true,
          payments: {
            orderBy: { dueOn: 'asc' },
            select: {
              id: true,
              dueOn: true,
              status: true,
              daysLate: true,
              amountPaise: true,
              reportedOn: true,
              resolvedAt: true,
            },
          },
        },
      },
      enquiries: {
        orderBy: { requestedOn: 'asc' },
        select: {
          id: true,
          requestedOn: true,
          purpose: true,
          lender: true,
        },
      },
      snapshots: {
        orderBy: { capturedAt: 'asc' },
        select: {
          id: true,
          capturedAt: true,
          engineVersion: true,
          summaryJson: true,
        },
      },
      actionPlans: {
        orderBy: { createdAt: 'asc' },
        select: {
          id: true,
          status: true,
          engineVersion: true,
          generatedAt: true,
          createdAt: true,
          items: {
            orderBy: { priority: 'asc' },
            select: {
              id: true,
              kind: true,
              priority: true,
              expectedImpact: true,
              rationale: true,
              status: true,
              resolvedAt: true,
              payDownPaise: true,
              ruleId: true,
            },
          },
        },
      },
      reportChecks: {
        orderBy: { checkedAt: 'asc' },
        select: {
          id: true,
          checkedAt: true,
          findingsJson: true,
        },
      },
    },
  },
} satisfies Prisma.UserSelect;

export type ExportUserRow = Prisma.UserGetPayload<{ select: typeof exportUserSelect }>;

/** One export document — JSON-safe by construction (no BigInt, no Date). */
export interface DataExport {
  formatVersion: 1;
  exportedAt: string;
  user: {
    email: string;
    phone: string | null;
    createdAt: string;
    emailVerifiedAt: string | null;
  };
  consents: ExportedConsent[];
  profiles: ExportedProfile[];
}

export interface ExportedConsent {
  kind: string;
  grantedAt: string;
  revokedAt: string | null;
}

export interface ExportedProfile {
  id: string;
  source: string;
  isCurrent: boolean;
  score: number | null;
  scoreBand: string | null;
  isThinFile: boolean;
  monthlyIncomePaise: string | null;
  createdAt: string;
  accounts: ExportedAccount[];
  enquiries: ExportedEnquiry[];
  snapshots: ExportedSnapshot[];
  actionPlans: ExportedPlan[];
  reportChecks: ExportedReportCheck[];
}

export interface ExportedAccount {
  id: string;
  type: string;
  lender: string | null;
  creditLimitPaise: string | null;
  currentBalancePaise: string | null;
  openedOn: string | null;
  tenureMonths: number | null;
  monthlyEmiPaise: string | null;
  status: string;
  statusChangedOn: string | null;
  payments: ExportedPayment[];
}

export interface ExportedPayment {
  id: string;
  dueOn: string;
  status: string;
  daysLate: number;
  amountPaise: string | null;
  reportedOn: string | null;
  resolvedAt: string | null;
}

export interface ExportedEnquiry {
  id: string;
  requestedOn: string;
  purpose: string;
  lender: string | null;
}

export interface ExportedSnapshot {
  id: string;
  capturedAt: string;
  engineVersion: string;
  summaryJson: Prisma.JsonValue;
}

export interface ExportedPlan {
  id: string;
  status: string;
  engineVersion: string;
  generatedAt: string;
  createdAt: string;
  items: ExportedPlanItem[];
}

export interface ExportedPlanItem {
  id: string;
  kind: string;
  priority: number;
  expectedImpact: string;
  rationale: string;
  status: string;
  resolvedAt: string | null;
  payDownPaise: string | null;
  ruleId: string | null;
}

export interface ExportedReportCheck {
  id: string;
  checkedAt: string;
  findingsJson: Prisma.JsonValue;
}

/** BigInt paise → base-10 string, or null. The ONLY money conversion here. */
function paiseToJson(value: bigint | null): string | null {
  return value === null ? null : value.toString(10);
}

function iso(value: Date | null): string | null {
  return value === null ? null : value.toISOString();
}

function exportPayment(payment: ExportUserRow['profiles'][number]['accounts'][number]['payments'][number]): ExportedPayment {
  return {
    id: payment.id,
    dueOn: payment.dueOn.toISOString(),
    status: payment.status,
    daysLate: payment.daysLate,
    amountPaise: paiseToJson(payment.amountPaise),
    reportedOn: iso(payment.reportedOn),
    resolvedAt: iso(payment.resolvedAt),
  };
}

function exportAccount(account: ExportUserRow['profiles'][number]['accounts'][number]): ExportedAccount {
  return {
    id: account.id,
    type: account.type,
    lender: account.lender,
    creditLimitPaise: paiseToJson(account.creditLimitPaise),
    currentBalancePaise: paiseToJson(account.currentBalancePaise),
    openedOn: iso(account.openedOn),
    tenureMonths: account.tenureMonths,
    monthlyEmiPaise: paiseToJson(account.monthlyEmiPaise),
    status: account.status,
    statusChangedOn: iso(account.statusChangedOn),
    payments: account.payments.map(exportPayment),
  };
}

function exportProfile(profile: ExportUserRow['profiles'][number]): ExportedProfile {
  return {
    id: profile.id,
    source: profile.source,
    isCurrent: profile.isCurrent,
    score: profile.score,
    scoreBand: profile.scoreBand,
    isThinFile: profile.isThinFile,
    monthlyIncomePaise: paiseToJson(profile.monthlyIncomePaise),
    createdAt: profile.createdAt.toISOString(),
    accounts: profile.accounts.map(exportAccount),
    enquiries: profile.enquiries.map((enquiry) => ({
      id: enquiry.id,
      requestedOn: enquiry.requestedOn.toISOString(),
      purpose: enquiry.purpose,
      lender: enquiry.lender,
    })),
    snapshots: profile.snapshots.map((snapshot) => ({
      id: snapshot.id,
      capturedAt: snapshot.capturedAt.toISOString(),
      engineVersion: snapshot.engineVersion,
      summaryJson: snapshot.summaryJson,
    })),
    actionPlans: profile.actionPlans.map((plan) => ({
      id: plan.id,
      status: plan.status,
      engineVersion: plan.engineVersion,
      generatedAt: plan.generatedAt.toISOString(),
      createdAt: plan.createdAt.toISOString(),
      items: plan.items.map((item) => ({
        id: item.id,
        kind: item.kind,
        priority: item.priority,
        expectedImpact: item.expectedImpact,
        rationale: item.rationale,
        status: item.status,
        resolvedAt: iso(item.resolvedAt),
        payDownPaise: paiseToJson(item.payDownPaise),
        ruleId: item.ruleId,
      })),
    })),
    reportChecks: profile.reportChecks.map((check) => ({
      id: check.id,
      checkedAt: check.checkedAt.toISOString(),
      findingsJson: check.findingsJson,
    })),
  };
}

/** Build the complete export document for one user's fetched rows. */
export function buildDataExport(user: ExportUserRow, exportedAt: Date): DataExport {
  return {
    formatVersion: 1,
    exportedAt: exportedAt.toISOString(),
    user: {
      email: user.email,
      phone: user.phone,
      createdAt: user.createdAt.toISOString(),
      emailVerifiedAt: iso(user.emailVerifiedAt),
    },
    consents: user.consents.map((consent) => ({
      kind: consent.kind,
      grantedAt: consent.grantedAt.toISOString(),
      revokedAt: iso(consent.revokedAt),
    })),
    profiles: user.profiles.map(exportProfile),
  };
}
