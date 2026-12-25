import { getServerSession } from 'next-auth';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { authOptions } from '@/lib/auth/options';
import { prisma } from '@/lib/db';
import { PrismaProfileStore } from '@/lib/profile/profile-db';
import { toEngineInput } from '@/lib/profile/engine-input';
import { serializeEngineInput } from '@/lib/simulator/view';
import { SimulatorPanel } from '@/components/simulator/SimulatorPanel';
import { DemoBanner } from '@/components/dashboard/DemoBanner';

/**
 * The what-if simulator — fully server-rendered shell. The authenticated
 * user's current profile becomes a serialized engine input (paise as
 * base-10 strings); the pure engine itself runs client-side in the panel.
 * The simulation writes nothing anywhere: there is no action boundary here
 * because nothing mutates.
 */

const CTA_CLASSES =
  'mt-2 inline-block rounded-control bg-brand-500 px-4 py-2 font-semibold text-surface transition-colors hover:bg-brand-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500';

export default async function SimulatorPage() {
  const session = await getServerSession(authOptions);
  if (!session?.user.id) redirect('/login');

  let view: React.ReactNode;
  try {
    const profile = await new PrismaProfileStore(prisma).findCurrentProfile(session.user.id);
    if (!profile) {
      view = (
        <section
          className="max-w-2xl rounded-card border border-surface-border bg-surface p-5 shadow-card sm:p-6"
          aria-labelledby="simulator-empty-heading"
        >
          <h2 id="simulator-empty-heading" className="mb-2 mt-0 text-lg font-semibold tracking-tight text-ink-900">
            Nothing to simulate yet
          </h2>
          <p className="text-sm leading-relaxed text-ink-600">
            The simulator works on your credit card and BNPL balances — create a profile first.
          </p>
          <Link className={CTA_CLASSES} href="/profile/new">
            Create your profile
          </Link>
        </section>
      );
    } else {
      // The engine never reads the clock — asOf is supplied at this edge.
      const engineInput = toEngineInput(profile, new Date().toISOString());
      const labels = profile.accounts.map((account) => ({
        id: account.id,
        label: account.lender ?? account.type,
      }));
      view = (
        <>
          {profile.source === 'DEMO' ? <DemoBanner /> : null}
          <SimulatorPanel input={serializeEngineInput(engineInput)} accountLabels={labels} />
        </>
      );
    }
  } catch {
    view = (
      <section
        className="max-w-2xl rounded-card border border-surface-border bg-surface p-5 shadow-card sm:p-6"
        aria-labelledby="simulator-error-heading"
        role="alert"
      >
        <h2 id="simulator-error-heading" className="mb-2 mt-0 text-lg font-semibold tracking-tight text-ink-900">
          We could not load the simulator
        </h2>
        <p className="text-sm leading-relaxed text-ink-600">
          Something went wrong on our side while reading your profile.
        </p>
        <p>
          <Link className={CTA_CLASSES} href="/simulator">
            Try again
          </Link>
        </p>
      </section>
    );
  }
  return view;
}
