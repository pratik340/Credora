import { getServerSession } from 'next-auth';
import { redirect } from 'next/navigation';
import { ENGINE_VERSION } from '@credora/engine';
import { authOptions } from '@/lib/auth/options';
import { prisma } from '@/lib/db';
import { PrismaProfileStore } from '@/lib/profile/profile-db';
import { PrismaProgressStore } from '@/lib/progress/store';
import { toTimelineView } from '@/lib/progress/view';
import { DemoBanner } from '@/components/dashboard/DemoBanner';
import { PaymentForm } from '@/components/app/PaymentForm';
import { TimelineView } from '@/components/progress/TimelineView';
import { SupportContact } from '@/components/legal/SupportContact';

/**
 * The P4 progress tracker — server-rendered snapshot timeline plus the manual
 * payment check-in. Check-in reuses the EXISTING payment entry path
 * (PaymentForm → addPaymentAction → addPaymentToAccount, which forks on a
 * DEMO profile) — no new payment write mechanism (locked decision A5), and
 * recorded payments reach the next analysis through the dashboard's ordinary
 * stateless re-analysis.
 *
 * The redirect for signed-out visitors happens BEFORE the try block (same
 * pattern as the dashboard): redirect() throws a control-flow signal that
 * must never be caught.
 */

const CARD_CLASSES = 'rounded-card border border-surface-border bg-surface p-5 shadow-card sm:p-6';
const H2_CLASSES = 'mb-2 mt-0 text-lg font-semibold tracking-tight text-ink-900';
const MUTED_CLASSES = 'text-sm leading-relaxed text-ink-600';
const CTA_CLASSES =
  'mt-2 inline-block rounded-control border border-surface-border bg-surface px-4 py-2 font-semibold text-brand-600 shadow-card transition-colors hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500';

export default async function ProgressPage() {
  const session = await getServerSession(authOptions);
  if (!session?.user.id) redirect('/login');

  let content;
  try {
    const profile = await new PrismaProfileStore(prisma).findCurrentProfile(session.user.id);
    if (!profile) {
      content = (
        <section className={`${CARD_CLASSES} max-w-2xl`} aria-labelledby="no-profile-heading">
          <h2 id="no-profile-heading" className={H2_CLASSES}>
            No profile to track
          </h2>
          <p className={MUTED_CLASSES}>
            Progress tracking follows your credit profile. Create one first, and Credora will start
            recording a snapshot (at most one per day) each time you open your dashboard.
          </p>
          <a className={CTA_CLASSES} href="/profile/new">
            Create your profile
          </a>
        </section>
      );
    } else {
      const isDemo = profile.source === 'DEMO';
      const snapshots = await new PrismaProgressStore(prisma).findSnapshots(profile.id);
      const timeline = toTimelineView(snapshots, ENGINE_VERSION);
      const accountOptions = profile.accounts.map((account) => ({
        value: account.id,
        label: `${account.lender ?? 'Unnamed lender'} — ${account.type.toLowerCase().replace(/_/g, ' ')}`,
      }));
      content = (
        <>
          {isDemo ? (
            <>
              <DemoBanner />
              {timeline.state === 'ready' ? (
                // The seeded sample's backdated snapshot history — the same
                // timeline component a real profile gets. Snapshots here were
                // written by the seeder through the ordinary capture store;
                // interactive capture still never writes on a DEMO profile.
                <TimelineView model={timeline} />
              ) : (
                <section className={CARD_CLASSES} aria-labelledby="demo-progress-heading">
                  <h2 id="demo-progress-heading" className={H2_CLASSES}>
                    No timeline for the sample profile
                  </h2>
                  <p className={MUTED_CLASSES}>
                    Progress snapshots are recorded only on your own profile. Editing the sample
                    creates your own copy, and that copy starts with a fresh timeline.
                  </p>
                </section>
              )}
              <section className={CARD_CLASSES} aria-labelledby="demo-checkin-heading">
                <h2 id="demo-checkin-heading" className={H2_CLASSES}>
                  Payment check-in
                </h2>
                <p className={MUTED_CLASSES}>
                  Paid an EMI or card bill? Recording one on the sample creates your own copy —
                  the sample itself is never modified.
                </p>
                <PaymentForm accounts={accountOptions} />
              </section>
            </>
          ) : (
            <>
              <TimelineView model={timeline} />
              <section className={CARD_CLASSES} aria-labelledby="checkin-heading">
                <h2 id="checkin-heading" className={H2_CLASSES}>
                  Payment check-in
                </h2>
                <p className={MUTED_CLASSES}>
                  Paid an EMI or card bill? Record it here. Recorded payments feed straight into
                  your next dashboard analysis — the tracker never invents history on your behalf.
                </p>
                <PaymentForm accounts={accountOptions} />
              </section>
            </>
          )}
        </>
      );
    }
  } catch {
    content = (
      <section className={`${CARD_CLASSES} max-w-2xl`} aria-labelledby="error-heading" role="alert">
        <h2 id="error-heading" className={H2_CLASSES}>
          We could not load your progress
        </h2>
        <p className={MUTED_CLASSES}>Something went wrong on our side while reading your snapshot history.</p>
        <p>
          <a className={CTA_CLASSES} href="/progress">
            Try again
          </a>
        </p>
        <p className={`mt-3 ${MUTED_CLASSES}`}>
          If this keeps happening, please{' '}
          <SupportContact className="text-brand-700 underline-offset-2 hover:underline" />.
        </p>
      </section>
    );
  }

  return (
    <div className="space-y-6">
      <header className="max-w-2xl">
        <h1 className="mt-0 text-2xl font-bold tracking-tight text-ink-900">Progress</h1>
        <p className="mt-2 text-sm leading-relaxed text-ink-600">
          How your Credora Profile Strength and utilization have moved over time, from snapshots
          taken when you open your dashboard. Numbers scored under different rule sets are shown
          separately and never compared as one series.
        </p>
      </header>
      {content}
    </div>
  );
}
