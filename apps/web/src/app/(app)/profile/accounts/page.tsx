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
 */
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
    <div>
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

      <section className="card-plain" aria-labelledby="accounts-heading">
        <h1 id="accounts-heading">Your accounts</h1>
        {profile.accounts.length === 0 ? (
          <p className="field-hint">No accounts yet — add your first credit line below.</p>
        ) : (
          <ul className="plain-list">
            {profile.accounts.map((account) => (
              <li key={account.id}>
                <strong>{account.lender ?? account.type}</strong> — {account.type.toLowerCase().replace('_', ' ')} ·{' '}
                balance {formatInr(account.currentBalancePaise)}
                {account.creditLimitPaise === null ? '' : ` of ${formatInr(account.creditLimitPaise)}`} ·{' '}
                {account.status.toLowerCase().replace('_', ' ')} · {account.payments.length}{' '}
                {account.payments.length === 1 ? 'payment' : 'payments'}
              </li>
            ))}
          </ul>
        )}
        <h2>Add an account</h2>
        <AccountForm />
      </section>

      <section className="card-plain" aria-labelledby="payments-heading">
        <h1 id="payments-heading">Payments</h1>
        <p className="field-hint">
          Record how each due payment went, from your records or credit report.
        </p>
        <PaymentForm accounts={accountOptions} />
      </section>

      <section className="card-plain" aria-labelledby="enquiries-heading">
        <h1 id="enquiries-heading">Hard enquiries</h1>
        <p className="field-hint">
          A hard enquiry is a lender checking your file when you apply for credit. Add the ones
          from your report.
        </p>
        {profile.enquiries.length === 0 ? (
          <p className="field-hint">No enquiries recorded.</p>
        ) : (
          <ul className="plain-list">
            {profile.enquiries.map((enquiry) => (
              <li key={enquiry.id}>
                <strong>{enquiry.lender ?? enquiry.purpose}</strong> — {enquiry.purpose.toLowerCase().replace('_', ' ')} ·{' '}
                {enquiry.requestedOn.toISOString().slice(0, 10)}
              </li>
            ))}
          </ul>
        )}
        <h2>Add an enquiry</h2>
        <EnquiryForm />
      </section>
    </div>
  );
}
