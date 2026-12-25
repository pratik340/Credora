import { getServerSession } from 'next-auth';
import { redirect } from 'next/navigation';
import { authOptions } from '@/lib/auth/options';
import DeleteDataForm from '@/components/app/DeleteDataForm';

/**
 * Data & privacy (P5): the two DPDP data-principal rights that are
 * self-serve — download everything (access) and delete everything
 * (erasure). Server-rendered shell; the deletion control re-authenticates
 * with a password before acting.
 */

const SECTION_CLASSES =
  'rounded-card border border-surface-border bg-surface p-5 shadow-card sm:p-6';

export default async function SettingsPage() {
  const session = await getServerSession(authOptions);
  if (!session?.user.id) redirect('/login');

  return (
    <div className="space-y-6">
      <header className="max-w-2xl">
        <h1 className="mt-0 text-2xl font-bold tracking-tight text-ink-900">Data &amp; privacy</h1>
        <p className="mt-2 text-sm leading-relaxed text-ink-600">
          Your data is yours. From here you can download a copy of everything Credora holds about
          you, or delete it permanently.
        </p>
      </header>

      <section className={SECTION_CLASSES} aria-labelledby="export-heading">
        <h2 id="export-heading" className="mb-2 mt-0 text-lg font-semibold tracking-tight text-ink-900">
          Download your data
        </h2>
        <p className="text-sm leading-relaxed text-ink-600">
          A structured JSON file of your profiles, accounts, payments, enquiries, action plans,
          snapshots and report checks. Amounts appear as exact paise values (1 rupee = 100 paise).
          Your password is never included.
        </p>
        <a
          className="mt-3 inline-block rounded-control border border-surface-border bg-surface px-4 py-2 font-semibold text-brand-600 shadow-card transition-colors hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500"
          href="/api/data-export"
          download
        >
          Download my data (JSON)
        </a>
      </section>

      <section
        className="rounded-card border border-[#f5c6cb] bg-surface p-5 shadow-card sm:p-6"
        aria-labelledby="delete-heading"
      >
        <h2 id="delete-heading" className="mb-2 mt-0 text-lg font-semibold tracking-tight text-ink-900">
          Delete my data
        </h2>
        <p className="text-sm leading-relaxed text-ink-600">
          Permanently deletes your account and every record linked to it — profiles, accounts,
          payments, enquiries, plans, snapshots, report checks, consent records and sign-in
          tokens. This cannot be undone. You will be signed out afterwards.
        </p>
        <DeleteDataForm />
      </section>
    </div>
  );
}
