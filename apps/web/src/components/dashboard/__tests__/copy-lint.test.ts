import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Copy-lint (anti-claim invariants): user-facing dashboard, plan, simulator,
 * and profile copy must never claim bureau reproduction, guaranteed
 * improvement, or live integrations. This scans the sources that render
 * P2/P3 copy.
 */

// Resolve from this test file's directory — not process.cwd() — so the test
// passes both standalone (repo root) and via the workspace runner (apps/web).
const WEB_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));

const SOURCES = [
  'src/components/dashboard/DashboardView.tsx',
  'src/components/dashboard/DemoBanner.tsx',
  'src/components/dashboard/TracePanel.tsx',
  'src/components/dashboard/ActionPlanCard.tsx',
  'src/components/simulator/SimulatorPanel.tsx',
  'src/components/app/ProfileForm.tsx',
  'src/components/app/AccountForm.tsx',
  'src/components/app/PaymentForm.tsx',
  'src/components/app/EnquiryForm.tsx',
  'src/actions/plan.ts',
  'src/actions/report-check.ts',
  'src/app/(app)/dashboard/page.tsx',
  'src/app/(app)/simulator/page.tsx',
  'src/app/(app)/profile/page.tsx',
  'src/app/(app)/profile/new/page.tsx',
  'src/app/(app)/profile/accounts/page.tsx',
  'src/app/(app)/report-check/page.tsx',
  'src/app/(app)/progress/page.tsx',
  'src/components/report-check/ReportCheckForm.tsx',
  'src/components/report-check/FindingsPanel.tsx',
  'src/components/progress/TimelineView.tsx',
  'src/app/page.tsx',
  // P5 legal + consent surfaces (PR-C)
  'src/app/privacy/page.tsx',
  'src/app/terms/page.tsx',
  'src/components/legal/DraftStatusBanner.tsx',
  'src/components/legal/SupportContact.tsx',
  'src/app/(auth)/register/page.tsx',
];

const FORBIDDEN: readonly { pattern: RegExp; why: string }[] = [
  { pattern: /guarantee/i, why: 'no guaranteed-improvement claims' },
  { pattern: /boost your (credit )?score/i, why: 'no promised score deltas' },
  { pattern: /raise your (credit )?score by/i, why: 'no promised score deltas' },
  { pattern: /CIBIL[- ]equivalent/i, why: 'no bureau-equivalence claims' },
  { pattern: /instant(ly)? (cibil|credit score|score)/i, why: 'no live-fetch implication' },
  { pattern: /fetch (your )?(credit )?score/i, why: 'no live-fetch implication' },
  { pattern: /official (cibil|bureau) (score|algorithm)/i, why: 'no bureau-algorithm claims' },
  { pattern: /reproduce[sd]? (the )?cibil/i, why: 'no algorithm-reproduction claims' },
];

describe('P2 copy lint', () => {
  it('contains no forbidden anti-claim phrases in any P2 surface', () => {
    const violations: string[] = [];
    for (const source of SOURCES) {
      const text = readFileSync(`${WEB_ROOT}${source}`, 'utf8');
      for (const { pattern, why } of FORBIDDEN) {
        const match = text.match(pattern);
        if (match) violations.push(`${source}: ${pattern} (${why}) — "${match[0]}"`);
      }
    }
    expect(violations).toEqual([]);
  });
});
