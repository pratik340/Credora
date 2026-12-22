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
import dashboardStyles from '@/components/dashboard/dashboard.module.css';

/**
 * The what-if simulator — fully server-rendered shell. The authenticated
 * user's current profile becomes a serialized engine input (paise as
 * base-10 strings); the pure engine itself runs client-side in the panel.
 * The simulation writes nothing anywhere: there is no action boundary here
 * because nothing mutates.
 */
export default async function SimulatorPage() {
  const session = await getServerSession(authOptions);
  if (!session?.user.id) redirect('/login');

  let view: React.ReactNode;
  try {
    const profile = await new PrismaProfileStore(prisma).findCurrentProfile(session.user.id);
    if (!profile) {
      view = (
        <section className={dashboardStyles.card}>
          <h2>Nothing to simulate yet</h2>
          <p>The simulator works on your credit card and BNPL balances — create a profile first.</p>
          <Link className={dashboardStyles.cta} href="/profile/new">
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
      <section className={dashboardStyles.card} role="alert">
        <h2>We could not load the simulator</h2>
        <p>Something went wrong on our side while reading your profile.</p>
        <p>
          <Link className={dashboardStyles.cta} href="/simulator">
            Try again
          </Link>
        </p>
      </section>
    );
  }
  return view;
}
