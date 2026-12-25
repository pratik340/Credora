import { getServerSession } from 'next-auth';
import { redirect } from 'next/navigation';
import { authOptions } from '@/lib/auth/options';
import { prisma } from '@/lib/db';
import { PrismaProfileStore } from '@/lib/profile/profile-db';
import { ProfileForm } from '@/components/app/ProfileForm';

/** First-run profile creation — USER_ENTERED by construction. */
export default async function NewProfilePage() {
  const session = await getServerSession(authOptions);
  if (!session?.user.id) redirect('/login');

  const profile = await new PrismaProfileStore(prisma).findCurrentProfile(session.user.id);
  if (profile) redirect('/profile');

  return (
    <section
      className="mx-auto max-w-2xl rounded-card border border-surface-border bg-surface p-5 shadow-card sm:p-6"
      aria-labelledby="new-profile-heading"
    >
      <h1 id="new-profile-heading" className="mt-0 text-2xl font-bold tracking-tight text-ink-900">
        Create your credit profile
      </h1>
      <p className="field-hint">
        Enter what you know from your credit report — accounts, payments, and enquiries come next.
        Credora never fetches your data from anywhere.
      </p>
      <ProfileForm mode="create" initial={{ score: '', isThinFile: false, monthlyIncome: '' }} />
    </section>
  );
}
