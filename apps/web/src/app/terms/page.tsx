import type { Metadata } from 'next';
import { AuthCard } from '@/components/auth/AuthCard';
import { DraftStatusBanner } from '@/components/legal/DraftStatusBanner';
import { SupportContact } from '@/components/legal/SupportContact';

export const metadata: Metadata = {
  title: 'Terms of use (draft) — Credora',
  description:
    'The rules for using Credora, and what the product does and does not do. Draft pending legal review.',
};

/**
 * Terms of use — DRAFT pending legal review (locked P5 decision). The
 * commitments below restate the product's own locked, test-enforced
 * constraints (no bureau connection, no promised improvement, labeled
 * sample data); nothing here creates an obligation the code does not carry.
 */
export default function TermsPage() {
  return (
    <AuthCard>
      <h1>Terms of use</h1>
      <p className="lede">The rules for using Credora, in plain language.</p>
      <DraftStatusBanner />

      <h2>What Credora is</h2>
      <p>
        Credora is a tool for understanding the credit profile you describe to it. You enter
        details about your credit lines, payments, and enquiries — or explore with a clearly-labeled
        sample profile — and Credora explains what its own rules say about that picture.
      </p>

      <h2>What Credora is not</h2>
      <ul>
        <li>
          <strong>Not a credit bureau and not connected to one.</strong> Credora never fetches your
          credit score or report from CIBIL or any other bureau, bank, or account aggregator. Every
          number starts with something you typed.
        </li>
        <li>
          <strong>Not a lender or a loan arranger.</strong> Nothing here is an offer of credit, and
          Credora does not take applications.
        </li>
        <li>
          <strong>Not professional advice.</strong> The output is general information about the
          data you entered, not financial, legal, or tax advice for your situation.
        </li>
      </ul>

      <h2>How to read the numbers</h2>
      <ul>
        <li>
          A credit score shown on a 300–900 scale is one you entered yourself from your own credit
          report. Credora does not produce, update, or verify it.
        </li>
        <li>
          <strong>Credora Profile Strength</strong> (0–100) is a separate measure computed by
          Credora&apos;s own transparent rules. It is not a credit score, not on the 300–900 scale,
          and does not predict what any bureau will report.
        </li>
        <li>
          Every number links back to the rule that produced it, so you can check the reasoning
          yourself.
        </li>
      </ul>

      <h2>What we do not promise</h2>
      <p>
        Credora suggests actions you could take — pay down a balance, keep EMIs on time, space out
        applications — and explains why each one matters. It never promises that your credit score
        will improve, by any amount, in any time frame. What a bureau reports after you take an
        action is between you and the bureau.
      </p>

      <h2>Your responsibilities</h2>
      <ul>
        <li>Enter accurate details; the analysis is only as good as what you put in.</li>
        <li>Use your own data only — do not enter anyone else&apos;s information.</li>
        <li>Keep your password confidential; you are responsible for activity under your account.</li>
        <li>Use the product lawfully and do not attempt to disrupt or misuse it.</li>
      </ul>

      <h2>Sample data</h2>
      <p>
        The sample profile is simulated, marked as simulated on every screen that shows it, and
        exists so you can explore safely. It is not anyone&apos;s real data, including yours.
      </p>

      <h2>Accounts</h2>
      <ul>
        <li>You must verify your email address before your account works.</li>
        <li>One person, one account; keep your details current.</li>
        <li>
          You can stop using Credora at any time and delete your account and data yourself under{' '}
          <a href="/settings">Data &amp; privacy</a> — the privacy notice explains what that covers.
        </li>
      </ul>

      <h2>If something goes wrong</h2>
      <p>
        If the product misbehaves, or you disagree with something here, <SupportContact /> and we
        will look into it.
      </p>

      <h2>Changes to these Terms</h2>
      <p>
        Material changes will be reflected on this page. The draft banner above comes off only
        after legal review.
      </p>
    </AuthCard>
  );
}
