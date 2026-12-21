/**
 * Versioned rule configuration — the single source of every threshold and
 * weight the engine applies (blueprint: determinism contract).
 *
 * These values are Credora's own transparent heuristics. They are NOT
 * CIBIL's algorithm and must never be presented as such. A rule change that
 * alters a golden output must bump ENGINE_VERSION and update the snapshot
 * tests deliberately.
 */
import type { PaymentStatus } from './types.js';

/** Pins which rule set produced an output. Bump on any behavioral rule change. */
export const ENGINE_VERSION = '1.0.0-p1';

export interface EngineRules {
  /** A profile younger than this takes the new-to-credit path (NTC-001). */
  readonly minHistoryMonths: number;
  /** Trailing window for payment-history scoring. */
  readonly paymentWindowMonths: number;
  /** DPD-bucket severity per payment status: v(p) = 1 − s(p)/4. */
  readonly paymentSeverity: Readonly<Record<PaymentStatus, number>>;
  /** Recency weight r(p) = max(floor, decay ^ floor(monthsSinceDue)). */
  readonly recencyDecayPerMonth: number;
  readonly recencyFloor: number;
  /** Trailing window for hard-enquiry counting. */
  readonly enquiryWindowMonths: number;
  /** Home/auto pulls within this many days of each other collapse into ONE rate-shopping event. */
  readonly rateShoppingWindowDays: number;
  /** Enquiry burst: at this grouped count (or more) the AVOID_NEW_CREDIT action fires. */
  readonly enquiryBurstThreshold: number;
  /** Months of history for a full age score (5 years to max). */
  readonly ageMaxMonths: number;
  /** Distinct credit kinds for a full mix score. */
  readonly mixKindsForFullScore: number;
  /** Factor weights — renormalized proportionally when a factor is excluded. */
  readonly weights: Readonly<{
    paymentHistory: number;
    utilization: number;
    mixAge: number;
    enquiries: number;
  }>;
  /** Utilization band edges on the ratio (not percentage): ≤0.3 LOW, ≤0.5 MODERATE, ≤0.9 HIGH, else MAXED. */
  readonly utilizationBands: Readonly<{ lowMax: number; moderateMax: number; highMax: number }>;
  /**
   * Utilization factor score mapping (pinned Credora heuristic, delegated to
   * DEFAULT_RULES by the blueprint's evidence log): linear and monotonic,
   * score = clamp(1 − ratio, 0, 1). Continuous at every band edge
   * (0.3 → 0.7, 0.5 → 0.5, 0.9 → 0.1), so no discontinuity in the composite.
   */
  readonly utilizationTargetRatio: number;
  /** Profile Strength bands: ≥80 EXCELLENT · 65–79 GOOD · 50–64 FAIR · 35–49 POOR · <35 BAD. */
  readonly strengthBands: Readonly<{
    excellentMin: number;
    goodMin: number;
    fairMin: number;
    poorMin: number;
  }>;
}

export const DEFAULT_RULES: EngineRules = {
  minHistoryMonths: 6,
  paymentWindowMonths: 24,
  paymentSeverity: {
    ON_TIME: 0,
    LATE_30: 1,
    LATE_60: 2,
    LATE_90_PLUS: 3,
    MISSED: 4,
  },
  recencyDecayPerMonth: 0.9,
  recencyFloor: 0.4,
  enquiryWindowMonths: 6,
  rateShoppingWindowDays: 14,
  enquiryBurstThreshold: 3,
  ageMaxMonths: 60,
  mixKindsForFullScore: 3,
  weights: {
    paymentHistory: 0.35,
    utilization: 0.3,
    mixAge: 0.2,
    enquiries: 0.15,
  },
  utilizationBands: { lowMax: 0.3, moderateMax: 0.5, highMax: 0.9 },
  utilizationTargetRatio: 0.3,
  strengthBands: { excellentMin: 80, goodMin: 65, fairMin: 50, poorMin: 35 },
};
