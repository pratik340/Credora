/**
 * What-if utilization simulator core (blueprint rev 3, §6).
 *
 * Reuses utilization() and analyzeProfile() with hypothetical balances and
 * shows the movement of Credora Profile Strength ONLY, labeled
 * "simulation — not a prediction" (bureau score movement may differ).
 * Current-state factors only; no time simulation in the MVP.
 */
import { analyzeProfile } from './profile.js';
import type { EngineRules } from './rules.js';
import { utilization } from './utilization.js';
import type {
  AccountInput,
  EnquiryInput,
  PaymentInput,
  TraceEntry,
} from './types.js';

export interface SimulatorScenario {
  /**
   * Hypothetical balances per account id. Accounts not listed keep their
   * real balance. Values are BigInt paise.
   */
  balanceOverridesPaise: Readonly<Record<string, bigint>>;
}

export interface SimulatorResult {
  /** Aggregate utilization under the scenario. */
  aggregateRatio: number | null;
  band: ReturnType<typeof utilization>['band'];
  /** Credora Profile Strength under the scenario (null on the NTC path). */
  strength: number | null;
  /** Strength − current strength. Positive = the scenario improves the index. */
  strengthDelta: number | null;
  /** Always present: the simulation disclaimer travels with the numbers. */
  disclaimer: string;
  trace: TraceEntry[];
}

export function simulateUtilization(
  current: {
    accounts: readonly AccountInput[];
    payments: readonly PaymentInput[];
    enquiries: readonly EnquiryInput[];
    asOf: string;
  },
  scenario: SimulatorScenario,
  rules: EngineRules,
): SimulatorResult {
  const trace: TraceEntry[] = [];
  const disclaimer = 'Simulation — not a prediction. Shows how Credora Profile Strength moves; your bureau score may change differently.';

  const hypotheticalAccounts: AccountInput[] = current.accounts.map((account) => {
    const override = scenario.balanceOverridesPaise[account.id];
    return override === undefined ? account : { ...account, currentBalancePaise: override };
  });
  const overriddenCount = Object.keys(scenario.balanceOverridesPaise).length;

  const currentAnalysis = analyzeProfile({ ...current }, rules);
  const scenarioAnalysis = analyzeProfile(
    {
      accounts: hypotheticalAccounts,
      payments: current.payments,
      enquiries: current.enquiries,
      asOf: current.asOf,
    },
    rules,
  );

  const util = utilization(hypotheticalAccounts, rules);

  const strengthDelta =
    currentAnalysis.strength !== null && scenarioAnalysis.strength !== null
      ? scenarioAnalysis.strength - currentAnalysis.strength
      : null;

  trace.push({
    rule: 'SIM-001',
    message:
      'What-if utilization simulation: analyzeProfile() re-run with hypothetical balances. Credora Profile Strength only — never a bureau-score prediction.',
    inputs: {
      asOf: current.asOf,
      overriddenAccounts: overriddenCount,
      scenarioStrength:
        scenarioAnalysis.strength === null ? null : Number(scenarioAnalysis.strength.toFixed(6)),
      currentStrength:
        currentAnalysis.strength === null ? null : Number(currentAnalysis.strength.toFixed(6)),
    },
    formula: 'delta = scenarioStrength − currentStrength (same engine version, same rules)',
    output: strengthDelta === null ? null : Number(strengthDelta.toFixed(6)),
  });

  return {
    aggregateRatio: util.aggregateRatio,
    band: util.band,
    strength: scenarioAnalysis.strength,
    strengthDelta,
    disclaimer,
    trace,
  };
}
