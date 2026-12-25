import { getServerSession } from 'next-auth';
import { redirect } from 'next/navigation';
import { authOptions } from '@/lib/auth/options';
import { prisma } from '@/lib/db';
import { PrismaProfileStore } from '@/lib/profile/profile-db';
import { PrismaReportCheckStore } from '@/lib/report-check/store';
import { DemoBanner } from '@/components/dashboard/DemoBanner';
import { ReportCheckForm } from '@/components/report-check/ReportCheckForm';
import { FindingsPanel } from '@/components/report-check/FindingsPanel';
import { SupportContact } from '@/components/legal/SupportContact';

/**
 * The P4 report checker — fully server-rendered shell around the structured
 * entry form and the latest stored findings. The redirect for signed-out
 * visitors happens BEFORE the try block (same pattern as the dashboard):
 * redirect() throws a control-flow signal that must never be caught.
 */

const CARD_CLASSES = 'rounded-card border border-surface-border bg-surface p-5 shadow-card sm:p-6';
const H2_CLASSES = 'mb-2 mt-0 text-lg font-semibold tracking-tight text-ink-900';
const MUTED_CLASSES = 'text-sm leading-relaxed text-ink-600';
const CTA_CLASSES =
  'mt-2 inline-block rounded-control border border-surface-border bg-surface px-4 py-2 font-semibold text-brand-600 shadow-card transition-colors hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500';

export default async function ReportCheckPage() {
  const session = await getServerSession(authOptions);
  if (!session?.user.id) redirect('/login');

  let content;
  try {
    const profile = await new PrismaProfileStore(prisma).findCurrentProfile(session.user.id);
    if (!profile) {
      content = (
        <section className={`${CARD_CLASSES} max-w-2xl`} aria-labelledby="no-profile-heading">
          <h2 id="no-profile-heading" className={H2_CLASSES}>
            No profile to check against
          </h2>
          <p className={MUTED_CLASSES}>
            The checker compares report details against a credit profile. Create your profile first,
            then add the details from your downloaded report here.
          </p>
          <a className={CTA_CLASSES} href="/profile/new">
            Create your profile
          </a>
        </section>
      );
    } else {
      const latestCheck = await new PrismaReportCheckStore(prisma).findLatest(profile.id);
      content = (
        <>
          {profile.source === 'DEMO' ? <DemoBanner /> : null}
          <ReportCheckForm />
          {latestCheck ? <FindingsPanel check={latestCheck} /> : null}
        </>
      );
    }
  } catch {
    content = (
      <section className={`${CARD_CLASSES} max-w-2xl`} aria-labelledby="error-heading" role="alert">
        <h2 id="error-heading" className={H2_CLASSES}>
          We could not load the report checker
        </h2>
        <p className={MUTED_CLASSES}>Something went wrong on our side while loading your latest check.</p>
        <p>
          <a className={CTA_CLASSES} href="/report-check">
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
        <h1 className="mt-0 text-2xl font-bold tracking-tight text-ink-900">Report health check</h1>
        <p className="mt-2 text-sm leading-relaxed text-ink-600">
          Add the details from your downloaded report — accounts, payment history highlights and
          personal details as printed. Credora checks what you enter for internal inconsistencies. It
          never contacts a credit bureau, and a finding is a potential inconsistency to review, not a
          verified error.
        </p>
      </header>
      {content}
    </div>
  );
}
