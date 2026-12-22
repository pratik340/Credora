import type { TraceEntry } from '@credora/engine';

/**
 * Plain TypeScript types for the P4 report-check domain. They mirror the
 * Prisma ReportCheck model but carry no Prisma imports, so the service and
 * UI stay testable without a database client.
 *
 * Retention contract (locked decision A3): ONLY findings, their trace and the
 * engine version are persisted. The raw report details the user typed are
 * never stored — the findings' structured context (rule, severity, message,
 * locator, context with paise as base-10 strings) is the entire record.
 */

/**
 * A finding as it is persisted and rendered. Field-by-field widened from the
 * engine's ReportFinding so JSON round-trips through the Json column stay
 * honestly typed instead of casting Prisma's loose JsonValue.
 */
export interface StoredReportFinding {
  rule: string;
  kind: string;
  category: string;
  severity: string;
  message: string;
  locator: {
    section: string;
    accountId?: string;
    relatedAccountIds?: readonly string[];
    paymentDueOn?: string;
    field?: string;
  };
  context: Readonly<Record<string, string | number | boolean | null>>;
}

export interface StoredReportCheckPayload {
  /** Pins which rule set produced the findings. */
  engineVersion: string;
  findings: StoredReportFinding[];
  trace: TraceEntry[];
}

export interface StoredReportCheckRecord {
  id: string;
  profileId: string;
  checkedAt: Date;
  payload: StoredReportCheckPayload;
}
