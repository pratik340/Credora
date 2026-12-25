import { getServerSession } from 'next-auth';
import { redirect } from 'next/navigation';
import { authOptions } from '@/lib/auth/options';
import { prisma } from '@/lib/db';
import { PrismaProfileStore } from '@/lib/profile/profile-db';
import { formatInr } from '@/lib/profile/format';
import { DemoBanner } from '@/components/dashboard/DemoBanner';
import { AccountForm } from '@/components/app/AccountForm';
import { PaymentForm } from '@/components/app/PaymentForm';
import { EnquiryForm } from '@/components/app/EnquiryForm';

/**
 * Account, payment, and enquiry entry — one page, three sections. Every list
 * row is user-entered (or DEMO-labeled) data; nothing here contacts a bureau.
 *
 * Status chip colors are presentation only, derived from the stored enum the
 * same way the dashboard derives its chips — no status is invented.
 */

const ACCOUNT_STATUS_CHIP: Record<string, string> = {
  ACTIVE: 'bg-[#e8f5e9] text-[#1b5e20]',
  CLOSED: 'bg-surface-muted text-ink-600',
  WRITTEN_OFF: 'bg-[#fdecea] text-[#a4262c]',
  SETTLED: 'bg-[#fff8e1] text-[#6b5200]',
};

function statusChipClass(status: string): string {
  return ACCOUNT_STATUS_CHIP[status] ?? 'bg-surface-muted text-ink-600';
}

const SECTION_CLASSES =
  'rounded-card border border-surface-border bg-surface p-5 shadow-card sm:p-6';
const H1_CLASSES = 'mt-0 text-2xl font-bold tracking-tight text-ink-900';
const H2_CLASSES = 'mb-2 mt-6 text-lg font-semibold tracking-tight text-ink-900';

export default async function AccountsPage() {
  const session = await getServerSession(authOptions);
  if (!session?.user.id) redirect('/login');

  const profile = await new PrismaProfileStore(prisma).findCurrentProfile(session.user.id);
  if (!profile) redirect('/profile/new');

  const accountOptions = profile.accounts.map((account) => ({
    value: account.id,
    label: `${account.lender ?? account.type} — ${formatInr(account.currentBalancePaise)}`,
  }));

  return (
    <div className="space-y-6">
      {profile.source === 'DEMO' ? (
        <>
          <DemoBanner />
          <p className="field-hint">
            Saving anything here — an account, a payment, or an enquiry — creates your own copy of
            the sample data and adds the entry to that copy. The sample profile itself stays
            unchanged.
          </p>
        </>
      ) : null}

      <section className={SECTION_CLASSES} aria-labelledby="accounts-heading">
        <h1 id="accounts-heading" className={H1_CLASSES}>
          Your accounts
        </h1>
        {profile.accounts.length === 0 ? (
          <p className="field-hint">No accounts yet — add your first credit line below.</p>
        ) : (
          <ul className="mb-0 mt-4 grid list-none gap-3 p-0 sm:grid-cols-2">
            {profile.accounts.map((account) => (
              <li
                key={account.id}
                className="rounded-control border border-surface-border bg-surface p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <strong className="font-semibold text-ink-900">
                    {account.lender ?? account.type}
                  </strong>
                  <span
                    className={`rounded-full px-2 py-0.5 text-xs font-semibold ${statusChipClass(account.status)}`}
                  >
                    {account.status.toLowerCase().replace('_', ' ')}
                  </span>
                </div>
                <p className="mb-0 mt-1.5 text-sm text-ink-600">
                  {account.type.toLowerCase().replace('_', ' ')} · balance{' '}
                  {formatInr(account.currentBalancePaise)}
                  {account.creditLimitPaise === null
                    ? ''
                    : ` of ${formatInr(account.creditLimitPaise)}`}{' '}
                  · {account.payments.length}{' '}
                  {account.payments.length === 1 ? 'payment' : 'payments'}
                </p>
              </li>
            ))}
          </ul>
        )}
        <h2 id="add-account-heading" className={H2_CLASSES}>
          Add an account
        </h2>
        <AccountForm />
      </section>

      <section className={SECTION_CLASSES} aria-labelledby="payments-heading">
        <h1 id="payments-heading" className={H1_CLASSES}>
          Payments
        </h1>
        <p className="field-hint">
          Record how each due payment went, from your records or credit report.
        </p>
        <PaymentForm accounts={accountOptions} />
      </section>

      <section className={SECTION_CLASSES} aria-labelledby="enquiries-heading">
        <h1 id="enquiries-heading" className={H1_CLASSES}>
          Hard enquiries
        </h1>
        <p className="field-hint">
          A hard enquiry is a lender checking your file when you apply for credit. Add the ones
          from your report.
        </p>
        {profile.enquiries.length === 0 ? (
          <p className="field-hint">No enquiries recorded.</p>
        ) : (
          <ul className="mb-0 mt-4 list-none p-0">
            {profile.enquiries.map((enquiry) => (
              <li
                key={enquiry.id}
                className="border-b border-surface-border/70 py-3 text-sm text-ink-600 last:border-b-0"
              >
                <strong className="font-semibold text-ink-900">
                  {enquiry.lender ?? enquiry.purpose}
                </strong>{' '}
                — {enquiry.purpose.toLowerCase().replace('_', ' ')} ·{' '}
                {enquiry.requestedOn.toISOString().slice(0, 10)}
              </li>
            ))}
          </ul>
        )}
        <h2 id="add-enquiry-heading" className={H2_CLASSES}>
          Add an enquiry
        </h2>
        <EnquiryForm />
      </section>
    </div>
  );
}
