import { getServerSession } from 'next-auth';
import { redirect } from 'next/navigation';
import { DEFAULT_RULES, analyzeProfile } from '@credora/engine';
import { authOptions } from '@/lib/auth/options';
import { prisma } from '@/lib/db';
import { PrismaProfileStore } from '@/lib/profile/profile-db';
import { PrismaPlanStore } from '@/lib/plan/plan-db';
import { toPlanSectionProps } from '@/lib/plan/view';
import { toEngineInput } from '@/lib/profile/engine-input';
import { DashboardView } from '@/components/dashboard/DashboardView';

/**
 * The dashboard — fully server-rendered. Maps the authenticated user's
 * current profile through the pure engine into the presentational view.
 *
 * The redirect for signed-out visitors happens BEFORE the try block: redirect()
 * throws a control-flow signal that must never be caught and re-rendered as
 * the error state. Only store/engine failures land in the error state.
 */
export default async function DashboardPage() {
  const session = await getServerSession(authOptions);
  if (!session?.user.id) redirect('/login');

  let view;
  try {
    const profile = await new PrismaProfileStore(prisma).findCurrentProfile(session.user.id);
    if (!profile) {
      view = <DashboardView kind="no-profile" />;
    } else {
      // The engine never reads the clock — asOf is supplied at this edge.
      const analysis = analyzeProfile(toEngineInput(profile, new Date().toISOString()), DEFAULT_RULES);
      const plan = await new PrismaPlanStore(prisma).findLatestPlan(profile.id);
      view = (
        <DashboardView
          kind="ready"
          source={profile.source}
          score={profile.score}
          scoreBand={profile.scoreBand}
          isThinFile={profile.isThinFile}
          analysis={analysis}
          plan={toPlanSectionProps(plan)}
        />
      );
    }
  } catch {
    view = <DashboardView kind="error" />;
  }
  return view;
}
