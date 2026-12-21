/**
 * Hard-enquiry factor (blueprint rev 3, §3).
 *
 * Grouping first: home-loan and auto-loan hard enquiries within 14 days of
 * each other collapse into ONE shopping event (rate-shopping is not
 * credit-hunger). Then, over the trailing 6 months:
 *
 *   EQ = 1.0 if n = 0
 *      = 0.9 if n = 1
 *      = 0.7 if n = 2
 *      = max(0, 0.7 − 0.15·(n − 2)) if n ≥ 3   // 0.55 at 3, 0.40 at 4, …
 */
import { daysBetween } from './dates.js';
import type { EngineRules } from './rules.js';
import type { EnquiryInput, TraceEntry } from './types.js';

export interface EnquiriesResult {
  /** 0..1. Never excluded — an empty enquiry list is a perfect score. */
  score: number;
  /** Grouped hard enquiries inside the trailing window. */
  groupedCountInWindow: number;
  /** Raw enquiries inside the window before rate-shopping grouping. */
  rawCountInWindow: number;
  /** How many raw pulls collapsed into shopping events. */
  groupedAwayCount: number;
  trace: TraceEntry[];
}

const RATE_SHOPPING_PURPOSES: ReadonlySet<EnquiryInput['purpose']> = new Set([
  'HOME_LOAN',
  'AUTO_LOAN',
]);

export interface ShoppingEvent {
  representative: EnquiryInput;
  members: EnquiryInput[];
}

/**
 * Collapse home/auto pulls that are within `windowDays` of each other into
 * single shopping events. Greedy chain grouping over a date-sorted list:
 * each pull joins the current cluster if it is within the window of the
 * cluster's first member, so a chain of pulls 10 days apart is ONE event.
 */
export function groupRateShopping(
  enquiries: readonly EnquiryInput[],
  windowDays: number,
): { events: ShoppingEvent[]; groupedAway: number } {
  const shopping = enquiries
    .filter((enquiry) => RATE_SHOPPING_PURPOSES.has(enquiry.purpose))
    .sort((a, b) => daysBetween(b.requestedOn, a.requestedOn)); // ascending by date

  const events: ShoppingEvent[] = [];
  let current: EnquiryInput[] = [];
  for (const enquiry of shopping) {
    // current[0] is the cluster's oldest member (ascending sort); the gap
    // runs oldest → newest, so a positive day count means a real gap.
    if (
      current.length > 0 &&
      daysBetween(current[0]!.requestedOn, enquiry.requestedOn) > windowDays
    ) {
      events.push({ representative: current[0]!, members: current });
      current = [];
    }
    current.push(enquiry);
  }
  if (current.length > 0) events.push({ representative: current[0]!, members: current });

  return { events, groupedAway: shopping.length - events.length };
}

export function enquiries(
  allEnquiries: readonly EnquiryInput[],
  asOf: string,
  rules: EngineRules,
): EnquiriesResult {
  const trace: TraceEntry[] = [];

  // Trailing window on request dates, relative to asOf.
  const inWindow = allEnquiries.filter((enquiry) => {
    const daysAgo = daysBetween(enquiry.requestedOn, asOf);
    return daysAgo >= 0 && daysAgo <= rules.enquiryWindowMonths * 30;
  });

  const { events, groupedAway } = groupRateShopping(inWindow, rules.rateShoppingWindowDays);
  const nonShoppingCount = inWindow.filter(
    (enquiry) => !RATE_SHOPPING_PURPOSES.has(enquiry.purpose),
  ).length;
  const groupedCount = events.length + nonShoppingCount;

  trace.push({
    rule: 'EQ-001',
    message: 'Hard enquiries over the trailing window after rate-shopping grouping.',
    inputs: {
      asOf,
      rawInWindow: inWindow.length,
      groupedAway,
      groupedCount,
    },
    formula: 'home/auto pulls ≤14 days apart collapse into one shopping event',
    output: groupedCount,
  });

  const score = scoreOf(groupedCount);

  trace.push({
    rule: 'EQ-002',
    message: 'Enquiry factor score from the grouped count (step function).',
    inputs: { groupedCount },
    formula: 'EQ = 1.0 (n=0) · 0.9 (n=1) · 0.7 (n=2) · max(0, 0.7 − 0.15·(n−2)) (n≥3)',
    output: score,
  });

  return {
    score,
    groupedCountInWindow: groupedCount,
    rawCountInWindow: inWindow.length,
    groupedAwayCount: groupedAway,
    trace,
  };
}

function scoreOf(groupedCount: number): number {
  if (groupedCount === 0) return 1.0;
  if (groupedCount === 1) return 0.9;
  if (groupedCount === 2) return 0.7;
  return Math.max(0, 0.7 - 0.15 * (groupedCount - 2));
}
