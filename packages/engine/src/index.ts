/**
 * Credora analysis engine — pure TypeScript.
 *
 * Architectural rule (blueprint): this package imports NOTHING from apps/web,
 * no database client, and no framework code. It takes plain typed inputs and
 * returns plain typed outputs with a rule trace. Lint enforces this boundary.
 *
 * P1 ships the deterministic analysis modules: money serialization (§7),
 * precision-safe ratios, utilization (§1), payment history (§2), enquiries
 * (§3), mix & age (§4), the Profile Strength composite (§5), action-plan
 * rules (§6), the what-if simulator core (§6), and the credit report
 * health checker (P4).
 */

/** All money inside Credora is BigInt paise (₹1 = 100 paise). Never a float. */
export type Paise = bigint;

/**
 * Serialize BigInt paise to a base-10 string for JSON boundaries.
 * The single sanctioned serializer — raw BigInt must never reach
 * JSON.stringify, and money must never travel as a JSON number.
 */
export function serializePaise(amount: Paise): string {
  return amount.toString(10);
}

/** Parse a base-10 string back to BigInt paise. Throws on anything else. */
export function parsePaise(raw: string): Paise {
  if (!/^-?\d+$/.test(raw)) {
    throw new Error(`Invalid serialized paise amount: ${JSON.stringify(raw)}`);
  }
  return BigInt(raw);
}

/** Rupees → paise (exact, integer math). */
export function rupeesToPaise(rupees: bigint, paisePart = 0n): Paise {
  return rupees * 100n + paisePart;
}

export { safeRatio, RATIO_SCALE } from './safe-ratio.js';
export { parseIsoDate, monthsBetween, daysBetween } from './dates.js';
export { DEFAULT_RULES, ENGINE_VERSION, type EngineRules } from './rules.js';
export type {
  AccountType,
  AccountStatus,
  AccountInput,
  PaymentStatus,
  PaymentInput,
  OverdueObligationInput,
  EnquiryPurpose,
  EnquiryInput,
  TraceEntry,
} from './types.js';
export {
  utilization,
  utilBand,
  validatedRevolvingAccounts,
  type UtilizationBand,
  type UtilizationFinding,
  type UtilizationResult,
} from './utilization.js';
export {
  paymentHistory,
  type PaymentHistoryResult,
} from './payment-history.js';
export {
  enquiries,
  groupRateShopping,
  type EnquiriesResult,
  type ShoppingEvent,
} from './enquiries.js';
export {
  mixAge,
  creditKindOf,
  type CreditKind,
  type MixAgeResult,
} from './mix-age.js';
export {
  analyzeProfile,
  type FactorKey,
  type FactorResult,
  type ScoreBand,
  type ProfileInput,
  type ProfileAnalysis,
} from './profile.js';
export {
  actionPlan,
  type ActionKind,
  type ActionItem,
  type ActionPlanResult,
} from './actions.js';
export {
  simulateUtilization,
  type SimulatorScenario,
  type SimulatorResult,
} from './simulator.js';
export {
  reportCheck,
  type ReportCheckInput,
  type ReportCheckResult,
  type ReportFinding,
  type ReportFindingCategory,
  type ReportFindingKind,
  type ReportFindingLocator,
  type ReportFindingRule,
  type ReportFindingSeverity,
  type ReportAccountInput,
  type ReportPaymentInput,
  type ReportPersonalDetails,
} from './report-check.js';
