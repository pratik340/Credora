import { getServerSession } from 'next-auth';
import { redirect } from 'next/navigation';
import { authOptions } from '@/lib/auth/options';
import { prisma } from '@/lib/db';
import { PrismaProfileStore } from '@/lib/profile/profile-db';
import { formatInr } from '@/lib/profile/format';
import { ProfileForm } from '@/components/app/ProfileForm';
import { DemoBanner } from '@/components/dashboard/DemoBanner';

/**
 * Edit the current profile's basics. On a DEMO profile the save forks a
 * USER_ENTERED copy (locked decision); the banner and the fork note make that
 * visible before the user commits.
 */
export default async function ProfilePage() {
  const session = await getServerSession(authOptions);
  if (!session?.user.id) redirect('/login');

  const profile = await new PrismaProfileStore(prisma).findCurrentProfile(session.user.id);
  if (!profile) redirect('/profile/new');

  return (
    <section className="card-plain" aria-labelledby="profile-heading">
      <h1 id="profile-heading">Your profile</h1>
      {profile.source === 'DEMO' ? (
        <>
          <DemoBanner />
          <p className="field-hint">
            This is a sample profile. Saving changes creates your own copy — the sample stays
            unchanged.
          </p>
        </>
      ) : null}
      <dl className="profile-summary">
        <dt>Monthly income</dt>
        <dd>{profile.monthlyIncomePaise === null ? 'Not entered' : formatInr(profile.monthlyIncomePaise)}</dd>
        <dt>Credit file</dt>
        <dd>{profile.isThinFile ? 'Thin file (under six months of history)' : 'Established'}</dd>
        <dt>Accounts</dt>
        <dd>{profile.accounts.length}</dd>
        <dt>Hard enquiries</dt>
        <dd>{profile.enquiries.length}</dd>
      </dl>
      <ProfileForm
        mode="edit"
        profileId={profile.id}
        source={profile.source}
        initial={{
          score: profile.score === null ? '' : String(profile.score),
          isThinFile: profile.isThinFile,
          monthlyIncome:
            profile.monthlyIncomePaise === null ? '' : (Number(profile.monthlyIncomePaise) / 100).toFixed(2),
        }}
      />
    </section>
  );
}
