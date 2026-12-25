import { getServerSession } from 'next-auth';
import { redirect } from 'next/navigation';
import { authOptions } from '@/lib/auth/options';
import { prisma } from '@/lib/db';
import { PrismaProfileStore } from '@/lib/profile/profile-db';
import { formatInr } from '@/lib/profile/format';
import { ProfileForm } from '@/components/app/ProfileForm';

/**
 * Edit the current profile's basics. On a DEMO profile the save forks a
 * USER_ENTERED copy (locked decision); ProfileForm shows the banner and fork
 * note next to the save action it applies to.
 */
export default async function ProfilePage() {
  const session = await getServerSession(authOptions);
  if (!session?.user.id) redirect('/login');

  const profile = await new PrismaProfileStore(prisma).findCurrentProfile(session.user.id);
  if (!profile) redirect('/profile/new');

  return (
    <section
      className="rounded-card border border-surface-border bg-surface p-5 shadow-card sm:p-6"
      aria-labelledby="profile-heading"
    >
      <h1 id="profile-heading" className="mt-0 text-2xl font-bold tracking-tight text-ink-900">
        Your profile
      </h1>
      <dl className="my-5 grid grid-cols-1 gap-3 rounded-control bg-surface-muted p-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <dt className="font-semibold text-ink-700">Monthly income</dt>
          <dd className="m-0 mt-0.5 text-ink-900">
            {profile.monthlyIncomePaise === null ? 'Not entered' : formatInr(profile.monthlyIncomePaise)}
          </dd>
        </div>
        <div>
          <dt className="font-semibold text-ink-700">Credit file</dt>
          <dd className="m-0 mt-0.5 text-ink-900">
            {profile.isThinFile ? 'Thin file (under six months of history)' : 'Established'}
          </dd>
        </div>
        <div>
          <dt className="font-semibold text-ink-700">Accounts</dt>
          <dd className="m-0 mt-0.5 text-ink-900">{profile.accounts.length}</dd>
        </div>
        <div>
          <dt className="font-semibold text-ink-700">Hard enquiries</dt>
          <dd className="m-0 mt-0.5 text-ink-900">{profile.enquiries.length}</dd>
        </div>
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
