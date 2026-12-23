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
export default async function ReportCheckPage() {
  const session = await getServerSession(authOptions);
  if (!session?.user.id) redirect('/login');

  let content;
  try {
    const profile = await new PrismaProfileStore(prisma).findCurrentProfile(session.user.id);
    if (!profile) {
      content = (
        <section className="card-plain" aria-labelledby="no-profile-heading">
          <h2 id="no-profile-heading">No profile to check against</h2>
          <p>
            The checker compares report details against a credit profile. Create your profile first,
            then add the details from your downloaded report here.
          </p>
          <a className="link-button" href="/profile/new">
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
      <section className="card-plain" aria-labelledby="error-heading" role="alert">
        <h2 id="error-heading">We could not load the report checker</h2>
        <p>Something went wrong on our side while loading your latest check.</p>
        <p>
          <a className="link-button" href="/report-check">
            Try again
          </a>
        </p>
        <p className="hint">
          If this keeps happening, please <SupportContact className="support-link" />.
        </p>
      </section>
    );
  }

  return (
    <div>
      <h1>Report health check</h1>
      <p>
        Add the details from your downloaded report — accounts, payment history highlights and
        personal details as printed. Credora checks what you enter for internal inconsistencies. It
        never contacts a credit bureau, and a finding is a potential inconsistency to review, not a
        verified error.
      </p>
      {content}
    </div>
  );
}
