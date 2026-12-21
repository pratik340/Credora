'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { FormField } from '@/components/auth/FormField';
import { Alert, SubmitButton } from '@/components/auth/SubmitButton';
import { DemoBanner } from '@/components/dashboard/DemoBanner';
import { profileBasicsSchema } from '@/schemas/profile';
import type { ProfileActionResult } from '@/lib/profile/action-result';
import type { ProfileSource } from '@/lib/profile/types';
import { createProfileAction, saveProfileBasicsAction } from '@/actions/profile';

/**
 * Create/edit profile basics. Validation runs client-side with the same Zod
 * schema the server action re-applies; money crosses as a rupee decimal
 * string. On a DEMO profile the edit forks: the server action creates a
 * USER_ENTERED copy and this form routes to the dashboard, where the fork
 * renders without the banner.
 */

export interface ProfileFormProps {
  mode: 'create' | 'edit';
  profileId?: string;
  source?: ProfileSource;
  initial: { score: string; isThinFile: boolean; monthlyIncome: string };
}

export function ProfileForm({ mode, profileId, source, initial }: ProfileFormProps) {
  const router = useRouter();
  const [score, setScore] = useState(initial.score);
  const [isThinFile, setThinFile] = useState(initial.isThinFile);
  const [monthlyIncome, setMonthlyIncome] = useState(initial.monthlyIncome);
  const [fieldErrors, setFieldErrors] = useState<{ score?: string; monthlyIncome?: string }>({});
  const [outcome, setOutcome] = useState<ProfileActionResult | null>(null);
  const [isPending, setPending] = useState(false);

  function validate(): boolean {
    const parsed = profileBasicsSchema.safeParse({
      score: score.trim() === '' ? null : Number(score),
      isThinFile,
      monthlyIncome: monthlyIncome.trim() === '' ? null : monthlyIncome.trim(),
    });
    if (parsed.success) {
      setFieldErrors({});
      return true;
    }
    const errors: { score?: string; monthlyIncome?: string } = {};
    for (const issue of parsed.error.issues) {
      const field = issue.path[0];
      if (field === 'score') errors.score = issue.message;
      if (field === 'monthlyIncome') errors.monthlyIncome = issue.message;
    }
    setFieldErrors(errors);
    return false;
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!validate()) return;
    setPending(true);
    setOutcome(null);
    try {
      const payload = {
        score: score.trim() === '' ? null : Number(score),
        isThinFile,
        monthlyIncome: monthlyIncome.trim() === '' ? null : monthlyIncome.trim(),
      };
      const result =
        mode === 'create'
          ? await createProfileAction(payload)
          : await saveProfileBasicsAction({ profileId: profileId ?? '', ...payload });
      setOutcome(result);
      if (result.ok) {
        router.push('/dashboard');
        router.refresh();
      }
    } catch {
      setOutcome({ ok: false, error: 'Something went wrong. Please try again.' });
    } finally {
      setPending(false);
    }
  }

  return (
    <div>
      {mode === 'edit' && source === 'DEMO' ? (
        <>
          <DemoBanner />
          <p className="field-hint">
            This is a sample profile. Saving your changes creates your own copy — the sample stays
            here, unchanged.
          </p>
        </>
      ) : null}
      {outcome ? (
        outcome.ok ? (
          <Alert variant="success">{outcome.message}</Alert>
        ) : (
          <Alert variant="error">{outcome.error}</Alert>
        )
      ) : null}
      <form onSubmit={handleSubmit} noValidate>
        <FormField
          id="score"
          label="Credit score (optional)"
          type="number"
          value={score}
          onChange={setScore}
          error={fieldErrors.score}
          hint="From your credit report, 300–900. Leave empty if you don't have one yet."
          autoComplete="off"
          required={false}
          disabled={isPending}
        />
        <div className="form-field">
          <label htmlFor="is-thin-file">Thin credit file</label>
          <input
            id="is-thin-file"
            type="checkbox"
            checked={isThinFile}
            onChange={(event) => setThinFile(event.target.checked)}
            disabled={isPending}
          />
          <p className="field-hint">Tick if you have had credit for less than six months.</p>
        </div>
        <FormField
          id="monthly-income"
          label="Monthly income in ₹ (optional)"
          type="text"
          value={monthlyIncome}
          onChange={setMonthlyIncome}
          error={fieldErrors.monthlyIncome}
          hint="Like 45000 or 45000.50 — used for context only."
          autoComplete="off"
          required={false}
          disabled={isPending}
        />
        <SubmitButton isPending={isPending} pendingLabel="Saving…">
          {mode === 'create' ? 'Create profile' : 'Save changes'}
        </SubmitButton>
      </form>
    </div>
  );
}
