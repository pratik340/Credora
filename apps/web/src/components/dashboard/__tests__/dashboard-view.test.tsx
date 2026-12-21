// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_RULES, analyzeProfile } from '@credora/engine';
import { DashboardView } from '@/components/dashboard/DashboardView';

/**
 * The four required dashboard states, the DEMO banner, and the trace panels —
 * the component is presentational, so each state is driven by props directly.
 */

const AS_OF = '2026-12-21T00:00:00.000Z';

function establishedAnalysis() {
  return analyzeProfile(
    {
      accounts: [
        {
          id: 'acc1',
          type: 'CREDIT_CARD',
          creditLimitPaise: 10_000_000n,
          currentBalancePaise: 2_000_000n,
          status: 'ACTIVE',
          openedOn: '2020-01-01',
        },
      ],
      payments: [{ accountId: 'acc1', dueOn: '2026-01-05', status: 'ON_TIME' }],
      enquiries: [],
      asOf: AS_OF,
    },
    DEFAULT_RULES,
  );
}

function newToCreditAnalysis() {
  return analyzeProfile(
    {
      accounts: [
        {
          id: 'acc-new',
          type: 'CREDIT_CARD',
          creditLimitPaise: 5_000_000n,
          currentBalancePaise: 1_000_000n,
          status: 'ACTIVE',
          openedOn: '2026-11-01',
        },
      ],
      payments: [],
      enquiries: [],
      asOf: AS_OF,
    },
    DEFAULT_RULES,
  );
}

afterEach(() => {
  cleanup();
});

describe('no-data state', () => {
  it('renders a call to action and no numbers', () => {
    render(<DashboardView kind="no-profile" />);
    expect(screen.getByRole('link', { name: /create your profile/i })).toHaveAttribute('href', '/profile/new');
    expect(screen.queryByText(/Profile Strength/i)).not.toBeInTheDocument();
  });
});

describe('error state', () => {
  it('renders a visible alert with a recovery action', () => {
    render(<DashboardView kind="error" />);
    expect(screen.getByRole('alert')).toHaveTextContent(/could not load your dashboard/i);
    expect(screen.getByRole('link', { name: /try again/i })).toHaveAttribute('href', '/dashboard');
  });
});

describe('scored user-entered profile', () => {
  it('shows the bureau score on the 300–900 scale with its band', () => {
    render(
      <DashboardView
        kind="ready"
        source="USER_ENTERED"
        score={742}
        scoreBand="GOOD"
        isThinFile={false}
        analysis={establishedAnalysis()}
      />,
    );
    expect(screen.getByRole('heading', { name: /your credit score/i })).toBeInTheDocument();
    expect(screen.getByText('742')).toBeInTheDocument();
    expect(screen.getByText('GOOD')).toBeInTheDocument();
    expect(screen.queryByText(/SIMULATED DATA/i)).not.toBeInTheDocument();
  });

  it('shows Profile Strength on its own 0–100 scale with a trace panel per number', () => {
    render(
      <DashboardView
        kind="ready"
        source="USER_ENTERED"
        score={742}
        scoreBand="GOOD"
        isThinFile={false}
        analysis={establishedAnalysis()}
      />,
    );
    const analysis = establishedAnalysis();
    expect(screen.getByText(analysis.strength?.toFixed(1) ?? '')).toBeInTheDocument();
    expect(screen.getAllByText(/why am i seeing this\?/i).length).toBeGreaterThanOrEqual(2);
    // Every factor is listed with its trace. The trace text repeats factor
    // names, so count-based assertions avoid duplicate-text errors.
    expect(screen.getAllByText(/payment history/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/credit utilization/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/credit mix & age/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText(/recent hard enquiries/i).length).toBeGreaterThanOrEqual(1);
  });

  it('never renders the Profile Strength value where the bureau score belongs', () => {
    const analysis = establishedAnalysis();
    render(
      <DashboardView
        kind="ready"
        source="USER_ENTERED"
        score={742}
        scoreBand="GOOD"
        isThinFile={false}
        analysis={analysis}
      />,
    );
    // The 300–900 number is the entered score only; the composite states its own scale.
    expect(screen.getByText(/not on the 300–900 scale/i)).toBeInTheDocument();
  });
});

describe('demo profile', () => {
  it('renders the SIMULATED DATA banner on every demo surface', () => {
    render(
      <DashboardView
        kind="ready"
        source="DEMO"
        score={null}
        scoreBand={null}
        isThinFile={false}
        analysis={establishedAnalysis()}
      />,
    );
    expect(screen.getByRole('status')).toHaveTextContent(/SIMULATED DATA/i);
    expect(screen.getByRole('status')).toHaveTextContent(/not obtained from any credit bureau/i);
  });
});

describe('new-to-credit / thin-file state', () => {
  it('shows guidance and never a fabricated number', () => {
    const analysis = newToCreditAnalysis();
    expect(analysis.available).toBe(false);
    render(
      <DashboardView
        kind="ready"
        source="USER_ENTERED"
        score={null}
        scoreBand={null}
        isThinFile={true}
        analysis={analysis}
      />,
    );
    expect(screen.getByText(/no credit score yet/i)).toBeInTheDocument();
    expect(screen.getByText(/credora never invents one/i)).toBeInTheDocument();
    // No 300–900 style number and no composite anywhere.
    expect(screen.queryByText(/your credit score/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/credora profile strength/i)).not.toBeInTheDocument();
    // The NTC rule is traceable.
    expect(screen.getByText(/why is there no profile strength\?/i)).toBeInTheDocument();
  });
});
