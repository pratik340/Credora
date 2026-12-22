// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_RULES, simulateUtilization } from '@credora/engine';
import { SimulatorPanel } from '@/components/simulator/SimulatorPanel';
import type { SerializedSimulatorInput } from '@/lib/simulator/view';

/**
 * The simulator panel: the UNCHANGED P1 engine runs client-side over the
 * serialized input; nothing is ever written back; the disclaimer travels
 * with every render; NTC users never see a fabricated strength or delta.
 */

const DISCLAIMER = 'Simulation — not a prediction. Shows how Credora Profile Strength moves; your bureau score may change differently.';

/** One card at 80% utilization; strength is available (history since 2020). */
function serializedInput(overrides: Partial<SerializedSimulatorInput> = {}): SerializedSimulatorInput {
  return {
    accounts: [
      {
        id: 'card_1',
        type: 'CREDIT_CARD',
        creditLimitPaise: '10000000', // ₹1,00,000
        currentBalancePaise: '8000000', // ₹80,000 → 80% → HIGH
        status: 'ACTIVE',
        openedOn: '2020-01-01',
      },
    ],
    payments: [{ accountId: 'card_1', dueOn: '2026-01-05', status: 'ON_TIME' }],
    enquiries: [],
    asOf: '2026-12-21T00:00:00.000Z',
    ...overrides,
  };
}

const LABELS = [{ id: 'card_1', label: 'Sample Bank' }];

afterEach(() => {
  cleanup();
});

function inputFor(): HTMLInputElement {
  return screen.getByLabelText(/hypothetical balance/i) as HTMLInputElement;
}

describe('SimulatorPanel', () => {
  it('always shows the exact engine disclaimer and the current utilization', () => {
    render(<SimulatorPanel input={serializedInput()} accountLabels={LABELS} />);
    expect(screen.getByText(DISCLAIMER)).toBeInTheDocument();
    expect(screen.getAllByText(/80\.0% \(HIGH\)/).length).toBeGreaterThanOrEqual(1); // now and in the untouched scenario
    expect(screen.getByText(/credit limit ₹1,00,000/i)).toBeInTheDocument();
  });

  it('moves the scenario band and strength when a hypothetical balance is entered, without touching stored data', () => {
    const input = serializedInput();
    render(<SimulatorPanel input={input} accountLabels={LABELS} />);
    fireEvent.change(inputFor(), { target: { value: '1000' } }); // ₹1,000 → 1% → LOW

    expect(screen.getByText(/1\.0% \(LOW\)/)).toBeInTheDocument();
    expect(screen.getByText(/points on the 0–100 index/i)).toBeInTheDocument();
    // The serialized input the server passed is untouched — nothing was written back.
    expect(input.accounts[0]!.currentBalancePaise).toBe('8000000');
  });

  it('handles a zero-balance scenario and resets to the real balances', () => {
    render(<SimulatorPanel input={serializedInput()} accountLabels={LABELS} />);
    fireEvent.change(inputFor(), { target: { value: '0' } });
    expect(screen.getByText(/0\.0% \(LOW\)/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /reset to my real balances/i }));
    expect(screen.getAllByText(/80\.0% \(HIGH\)/).length).toBeGreaterThanOrEqual(1); // real state restored
    expect(inputFor().value).toBe('');
  });

  it('rejects invalid input inline and never shows a misleading result for it', () => {
    render(<SimulatorPanel input={serializedInput()} accountLabels={LABELS} />);
    for (const bad of ['-500', 'abc', '12.345']) {
      fireEvent.change(inputFor(), { target: { value: bad } });
      expect(screen.getByRole('alert')).toHaveTextContent(/enter a rupee amount/i);
      // The scenario stays at the REAL utilization while the input is invalid.
      expect(screen.getAllByText(/80\.0% \(HIGH\)/).length).toBeGreaterThanOrEqual(1);
    }
  });

  it('never fabricates a strength or delta for a new-to-credit profile', () => {
    render(
      <SimulatorPanel
        input={serializedInput({
          accounts: [{ ...serializedInput().accounts[0]!, openedOn: '2026-08-01' }], // < 6 months
        })}
        accountLabels={LABELS}
      />,
    );
    expect(screen.getAllByText(/no profile strength yet/i).length).toBeGreaterThanOrEqual(2); // current + scenario
    expect(screen.getByText(/does not substitute a zero or invent a number/i)).toBeInTheDocument();
    expect(screen.queryByText(/points on the 0–100 index/i)).not.toBeInTheDocument();
  });

  it('explains itself when there is no revolving credit to simulate', () => {
    render(
      <SimulatorPanel
        input={serializedInput({
          accounts: [
            { id: 'loan_1', type: 'HOME_LOAN', creditLimitPaise: null, currentBalancePaise: '4500000', status: 'ACTIVE', openedOn: '2020-01-01' },
          ],
          payments: [],
        })}
        accountLabels={[{ id: 'loan_1', label: 'HDFC Home Loan' }]}
      />,
    );
    expect(screen.getByText(/nothing to simulate/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/hypothetical balance/i)).not.toBeInTheDocument();
    expect(screen.getByText(DISCLAIMER)).toBeInTheDocument();
  });

  it('shows the same band the engine computes for an untouched panel', () => {
    const input = serializedInput();
    const engine = simulateUtilization(
      {
        accounts: [
          { id: 'card_1', type: 'CREDIT_CARD', creditLimitPaise: 10_000_000n, currentBalancePaise: 8_000_000n, status: 'ACTIVE', openedOn: '2020-01-01' },
        ],
        payments: [{ accountId: 'card_1', dueOn: '2026-01-05', status: 'ON_TIME' }],
        enquiries: [],
        asOf: input.asOf,
      },
      { balanceOverridesPaise: {} },
      DEFAULT_RULES,
    );
    render(<SimulatorPanel input={input} accountLabels={LABELS} />);
    expect(`${(engine.aggregateRatio! * 100).toFixed(1)}% (${engine.band})`).toBe('80.0% (HIGH)');
    expect(screen.getAllByText(/80\.0% \(HIGH\)/).length).toBeGreaterThanOrEqual(1);
  });
});
