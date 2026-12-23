// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_RULES, analyzeProfile } from '@credora/engine';
import { DashboardView } from '@/components/dashboard/DashboardView';
import { ActionPlanCard, usePlanActionRunner } from '@/components/dashboard/ActionPlanCard';
import type { ActionPlanSectionProps } from '@/lib/plan/view';

/**
 * The four required dashboard states, the DEMO banner, the trace panels, and
 * the P3b action-plan card — presentational components, so every state is
 * driven by props directly. The card's server actions are mocked; the plan
 * service and its store are covered by their own suites.
 */

const AS_OF = '2026-12-21T00:00:00.000Z';

const planActionMocks = vi.hoisted(() => ({
  generatePlanAction: vi.fn(),
  transitionItemAction: vi.fn(),
  dismissPlanAction: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: planActionMocks.refresh }) }));
vi.mock('@/actions/plan', () => ({
  generatePlanAction: planActionMocks.generatePlanAction,
  transitionItemAction: planActionMocks.transitionItemAction,
  dismissPlanAction: planActionMocks.dismissPlanAction,
}));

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

/** An active plan with both P1 item kinds, deliberately listed out of priority order. */
function activePlanView(): ActionPlanSectionProps {
  return {
    state: 'active',
    planId: 'plan_1',
    items: [
      {
        id: 'item_reduce',
        kind: 'REDUCE_UTILIZATION',
        priority: 2,
        expectedImpact: 'a high-leverage factor on your profile',
        rationale: 'Your card utilization is high; paying it below 30% helps.',
        payDown: '₹1,50,000',
        ruleId: 'ACT-002',
        status: 'PENDING',
      },
      {
        id: 'item_overdue',
        kind: 'PAY_OVERDUE',
        priority: 1,
        expectedImpact: 'the highest-leverage factor on your profile',
        rationale: 'You have a payment past due; clearing it first helps most.',
        payDown: null,
        ruleId: 'ACT-001',
        status: 'PENDING',
      },
    ],
  };
}

afterEach(() => {
  cleanup();
});

beforeEach(() => {
  planActionMocks.generatePlanAction.mockReset();
  planActionMocks.transitionItemAction.mockReset();
  planActionMocks.dismissPlanAction.mockReset();
  planActionMocks.refresh.mockReset();
  planActionMocks.generatePlanAction.mockResolvedValue({ ok: true, message: 'ok' });
  planActionMocks.transitionItemAction.mockResolvedValue({ ok: true, message: 'ok' });
  planActionMocks.dismissPlanAction.mockResolvedValue({ ok: true, message: 'ok' });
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
        plan={{ state: 'none' }}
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
        plan={{ state: 'none' }}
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
        plan={{ state: 'none' }}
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
        plan={{ state: 'none' }}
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
        plan={{ state: 'none' }}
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

describe('action plan card — no plan', () => {
  it('offers the generate action', async () => {
    render(<ActionPlanCard view={{ state: 'none' }} />);
    const button = screen.getByRole('button', { name: /create my action plan/i });
    fireEvent.click(button);
    expect(planActionMocks.generatePlanAction).toHaveBeenCalledTimes(1);
    expect(await screen.findByRole('status')).toBeInTheDocument();
    expect(planActionMocks.refresh).toHaveBeenCalled();
  });

  it('shows a failure message when generation fails', async () => {
    planActionMocks.generatePlanAction.mockResolvedValue({ ok: false, error: 'Something went wrong. Please try again.' });
    render(<ActionPlanCard view={{ state: 'none' }} />);
    fireEvent.click(screen.getByRole('button', { name: /create my action plan/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/something went wrong/i);
  });
});

describe('action plan card — active plan', () => {
  it('renders steps with their priority number, leverage wording, and pay-down amount', () => {
    render(<ActionPlanCard view={activePlanView()} />);
    // Priority number prefixes each step; the engine's wording appears verbatim.
    expect(screen.getByText(/1\. clear your overdue payments/i)).toBeInTheDocument();
    expect(screen.getByText(/2\. bring your utilization down/i)).toBeInTheDocument();
    expect(screen.getByText(/the highest-leverage factor on your profile/i)).toBeInTheDocument();
    expect(screen.getByText(/pay down about ₹1,50,000/i)).toBeInTheDocument();
    // Both pending steps expose their controls; the plan can be dismissed.
    expect(screen.getAllByRole('button', { name: /mark done/i })).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: /^skip$/i })).toHaveLength(2);
    expect(screen.getByRole('button', { name: /dismiss this plan/i })).toBeInTheDocument();
  });

  it('opens the rule behind a step via its persisted ruleId', () => {
    render(<ActionPlanCard view={activePlanView()} />);
    const disclosure = screen.getAllByText(/the rule behind this step/i)[0]!;
    fireEvent.click(disclosure.closest('summary') ?? disclosure);
    expect(screen.getByText(/ACT-001/)).toBeInTheDocument();
    expect(screen.getByText(/payment past due/i)).toBeInTheDocument();
  });

  it('marks a pending item done through the transition action and refreshes', async () => {
    render(<ActionPlanCard view={activePlanView()} />);
    const doneButtons = screen.getAllByRole('button', { name: /mark done/i });
    fireEvent.click(doneButtons[0]!); // first rendered item is priority 2 (item_reduce)
    expect(planActionMocks.transitionItemAction).toHaveBeenCalledWith({ itemId: 'item_reduce', resolution: 'DONE' });
    expect(await screen.findByRole('status')).toBeInTheDocument();
    expect(planActionMocks.refresh).toHaveBeenCalled();
  });

  it('skips a pending item through the transition action', async () => {
    render(<ActionPlanCard view={activePlanView()} />);
    fireEvent.click(screen.getAllByRole('button', { name: /^skip$/i })[0]!);
    expect(planActionMocks.transitionItemAction).toHaveBeenCalledWith({ itemId: 'item_reduce', resolution: 'SKIPPED' });
    expect(await screen.findByRole('status')).toBeInTheDocument();
  });

  it('prevents duplicate submissions while an operation is pending', async () => {
    planActionMocks.transitionItemAction.mockReturnValue(new Promise(() => {})); // never resolves
    render(<ActionPlanCard view={activePlanView()} />);
    fireEvent.click(screen.getAllByRole('button', { name: /mark done/i })[0]!);
    // Every control is disabled until the operation settles.
    expect(screen.getAllByRole('button', { name: /mark done/i }).every((button) => button.hasAttribute('disabled'))).toBe(true);
    expect(screen.getAllByRole('button', { name: /^skip$/i }).every((button) => button.hasAttribute('disabled'))).toBe(true);
    expect(screen.getByRole('button', { name: /dismiss this plan/i })).toHaveAttribute('disabled');
  });

  it('dismisses the plan through the dismiss action', async () => {
    render(<ActionPlanCard view={activePlanView()} />);
    fireEvent.click(screen.getByRole('button', { name: /dismiss this plan/i }));
    expect(planActionMocks.dismissPlanAction).toHaveBeenCalledWith({ planId: 'plan_1' });
    expect(await screen.findByRole('status')).toBeInTheDocument();
  });

  it('surfaces a safe error when a transition fails', async () => {
    planActionMocks.transitionItemAction.mockResolvedValue({ ok: false, error: 'That step was already handled.' });
    render(<ActionPlanCard view={activePlanView()} />);
    fireEvent.click(screen.getAllByRole('button', { name: /mark done/i })[0]!);
    expect(await screen.findByRole('alert')).toHaveTextContent(/already handled/i);
  });

  it('shows the pending status on every pending step, consistent with the resolved labels', () => {
    render(<ActionPlanCard view={activePlanView()} />);
    // Both fixture items are PENDING — each must visibly carry its status chip.
    expect(screen.getAllByText('to do')).toHaveLength(2);
  });

  it('re-enables the controls even when a server action rejects unexpectedly', async () => {
    // The runner's finally block is the fix under test: an unexpectedly
    // rejecting action must clear the pending marker (unsticking every
    // disabled control) while the rejection still propagates — nothing
    // swallowed. Asserted directly on the hook, deterministically.
    const onSettled = vi.fn();
    const { result } = renderHook(() => usePlanActionRunner(onSettled));
    const settled = result.current.run('item:1', () => Promise.reject(new Error('network gone')));

    await vi.waitFor(() => {
      expect(result.current.pendingStep).toBeNull();
    });
    await expect(settled).rejects.toThrow('network gone'); // propagation preserved
    expect(onSettled).not.toHaveBeenCalled(); // a rejected run never refreshes
  });

  it('clears the pending marker and settles normally on a resolved action', async () => {
    const onSettled = vi.fn();
    const { result } = renderHook(() => usePlanActionRunner(onSettled));
    // React 19 + RTL 16: state updates from the awaited run() must settle
    // inside an act scope, or they defer past the assertions below.
    await act(async () => {
      await result.current.run('generate', () => Promise.resolve({ ok: true, message: 'done' }));
    });
    expect(result.current.pendingStep).toBeNull();
    expect(result.current.outcome).toEqual({ ok: true, message: 'done' });
    expect(onSettled).toHaveBeenCalledTimes(1);
  });
});

describe('action plan card — completed plan', () => {
  it('renders the resolved summary without transition controls and offers regeneration', async () => {
    const completed: ActionPlanSectionProps = {
      state: 'completed',
      items: [
        { id: 'item_done', kind: 'PAY_OVERDUE', priority: 1, expectedImpact: 'highest leverage', rationale: 'cleared', payDown: null, ruleId: 'ACT-001', status: 'DONE' },
        { id: 'item_skipped', kind: 'AVOID_NEW_CREDIT', priority: 2, expectedImpact: 'moderate leverage', rationale: 'burst', payDown: null, ruleId: 'ACT-003', status: 'SKIPPED' },
      ],
    };
    render(<ActionPlanCard view={completed} />);
    expect(screen.getByText(/all steps handled/i)).toBeInTheDocument();
    expect(screen.getByText('done')).toBeInTheDocument();
    expect(screen.getByText('skipped')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /mark done/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /dismiss this plan/i })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /generate a fresh plan/i }));
    expect(planActionMocks.generatePlanAction).toHaveBeenCalledTimes(1);
    expect(await screen.findByRole('status')).toBeInTheDocument();
  });
});

describe('action plan card — healthy profile', () => {
  it('is covered by the no-plan state: a generation that finds nothing stays honest', async () => {
    planActionMocks.generatePlanAction.mockResolvedValue({
      ok: true,
      message: 'Your profile looks healthy right now — no action steps needed.',
    });
    render(<ActionPlanCard view={{ state: 'none' }} />);
    fireEvent.click(screen.getByRole('button', { name: /create my action plan/i }));
    expect(await screen.findByRole('status')).toHaveTextContent(/looks healthy right now/i);
    // No promised improvement anywhere in the card's copy.
    expect(screen.queryByText(/guarantee/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/boost/i)).not.toBeInTheDocument();
  });
});
