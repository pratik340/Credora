import type { Metadata } from 'next';
import { AuthCard } from '@/components/auth/AuthCard';
import { DraftStatusBanner } from '@/components/legal/DraftStatusBanner';
import { SupportContact } from '@/components/legal/SupportContact';

export const metadata: Metadata = {
  title: 'Privacy notice (draft) — Credora',
  description:
    'What data Credora collects, why, and the controls you have. Draft pending legal review.',
};

/**
 * Privacy notice — DRAFT pending legal review (locked P5 decision). Every
 * statement here describes what the code actually does today (verified
 * against the implementation this PR ships with); nothing is aspirational.
 * Plain-language, purpose-naming, no compliance claims.
 */
export default function PrivacyPage() {
  return (
    <AuthCard>
      <h1>Privacy notice</h1>
      <p className="lede">What we collect, why, and what you can do about it.</p>
      <DraftStatusBanner />

      <h2>The short version</h2>
      <p>
        Credora works only with information you type in, or with a clearly-labeled sample profile.
        We do not connect to any credit bureau, bank, or account aggregator, and we never ask for
        government identity numbers such as PAN or Aadhaar — the forms cannot accept them.
      </p>

      <h2>What we collect</h2>
      <ul>
        <li>
          <strong>Account data:</strong> your email address and a password, stored only as an
          unreadable cryptographic hash. We verify your email address before the account works.
        </li>
        <li>
          <strong>Credit profile data you enter:</strong> details about your credit lines — type of
          account, lender name (a display label only), credit limit, balance, dates, EMI amounts,
          payment records, and credit-enquiry records. If you enter a credit score, it is a number
          you read off your own credit report.
        </li>
        <li>
          <strong>Report-check entries:</strong> highlights you copy from your downloaded credit
          report, used only to run the report health check.
        </li>
        <li>
          <strong>Consent records:</strong> a note that you accepted these Terms and this notice
          when you registered.
        </li>
        <li>
          <strong>Technical records:</strong> email verification and password-reset tokens (stored
          as hashes, never in readable form), and the record of your acceptance.
        </li>
      </ul>

      <h2>What we do not collect</h2>
      <ul>
        <li>PAN, Aadhaar, or card numbers — the forms reject them by design.</li>
        <li>
          Anything fetched from a credit bureau, bank, or account aggregator. There is no such
          connection in Credora.
        </li>
      </ul>

      <h2>Why we use it (purposes)</h2>
      <ul>
        <li>Running your account: sign-in, email verification, and password reset.</li>
        <li>
          Producing your analysis: the dashboard, Credora Profile Strength, action plans, the
          what-if simulator, and the report health check — all computed from what you entered.
        </li>
        <li>Keeping the product safe: rate-limiting sign-in and recovery attempts.</li>
        <li>Keeping the record of your consents.</li>
      </ul>

      <h2>Sample data</h2>
      <p>
        Credora offers a clearly-labeled sample profile so you can explore before entering anything
        real. Sample data is stored separately from anything you enter, is marked as simulated on
        every screen that shows it, and editing it creates your own separate copy — the sample
        itself stays unchanged.
      </p>

      <h2>Report-check findings</h2>
      <p>
        When you run a report health check, Credora stores only the findings it produced — not the
        report details you typed in. Each new check replaces the previous findings.
      </p>

      <h2>Your controls</h2>
      <ul>
        <li>
          You enter, correct, or replace your credit data yourself at any time; nothing is fetched
          from elsewhere.
        </li>
        <li>
          <strong>Delete everything, yourself:</strong> under <a href="/settings">Data &amp;
          privacy</a> in your account, you can permanently delete your account and every record
          attached to it — profiles, accounts, payments, enquiries, plans, snapshots, report
          checks, consent records, and sign-in tokens. To confirm it is really you, you re-enter
          your password and tick an explicit confirmation; the deletion happens in one step and you
          are signed out afterwards. This cannot be undone.
        </li>
        <li>
          <strong>Download a copy, yourself:</strong> the same <a href="/settings">Data &amp;
          privacy</a> page gives you a structured JSON file of everything Credora holds about you —
          your profiles, accounts, payments, enquiries, action plans, snapshots, report checks, and
          consent records. Amounts appear as exact paise values; your password is never included.
        </li>
        <li>
          You can ask us to correct data you believe is wrong, or ask questions about this notice —{' '}
          <SupportContact />.
        </li>
      </ul>

      <h2>How long we keep things</h2>
      <ul>
        <li>
          Your profile data, accounts, payments, enquiries, plans, and report-check findings stay
          until you delete your account under <a href="/settings">Data &amp; privacy</a> or until
          we retire the service.
        </li>
        <li>
          Email verification links stop working after 24 hours and password-reset links after 1
          hour — after that they are rejected. The (hashed, unreadable) database rows behind them
          are not removed immediately; a periodic cleanup of those rows is planned separately.
        </li>
        <li>
          Consent records are kept while your account exists, as the record of your acceptance;
          when you delete your account, they are deleted with it.
        </li>
      </ul>

      <h2>Questions, requests, and grievances</h2>
      <p>
        For any question, correction, deletion request, or complaint, <SupportContact />. We will
        respond and, where we can act, act on it. (For a copy of your data or to delete it, the
        self-service controls above are the fastest route.)
      </p>
      <p>
        Deployment note: the support contact above is served from configuration
        (<code>SUPPORT_CONTACT_URL</code>). It must be set before Credora launches to production,
        so that this route always leads to a real destination.
      </p>

      <h2>Changes to this notice</h2>
      <p>
        If the way Credora handles data changes, this notice will be updated to describe it — and
        the draft banner above comes off only after legal review.
      </p>
    </AuthCard>
  );
}
