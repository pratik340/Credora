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
export default async function SettingsPage() {
  const session = await getServerSession(authOptions);
  if (!session?.user.id) redirect('/login');

  return (
    <div>
      <h1>Data &amp; privacy</h1>
      <p>
        Your data is yours. From here you can download a copy of everything Credora holds about
        you, or delete it permanently.
      </p>

      <section className="card-plain" aria-labelledby="export-heading">
        <h2 id="export-heading">Download your data</h2>
        <p>
          A structured JSON file of your profiles, accounts, payments, enquiries, action plans,
          snapshots and report checks. Amounts appear as exact paise values (1 rupee = 100 paise).
          Your password is never included.
        </p>
        <a className="link-button" href="/api/data-export" download>
          Download my data (JSON)
        </a>
      </section>

      <section className="card-plain" aria-labelledby="delete-heading">
        <h2 id="delete-heading">Delete my data</h2>
        <p>
          Permanently deletes your account and every record linked to it — profiles, accounts,
          payments, enquiries, plans, snapshots, report checks, consent records and sign-in
          tokens. This cannot be undone. You will be signed out afterwards.
        </p>
        <DeleteDataForm />
      </section>
    </div>
  );
}
