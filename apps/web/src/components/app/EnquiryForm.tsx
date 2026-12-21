'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { FormField } from '@/components/auth/FormField';
import { Alert, SubmitButton } from '@/components/auth/SubmitButton';
import { SelectField } from '@/components/app/SelectField';
import { enquiryInputSchema } from '@/schemas/profile';
import type { ProfileActionResult } from '@/lib/profile/action-result';
import { addEnquiryAction } from '@/actions/profile';

const ENQUIRY_PURPOSES = [
  { value: 'CREDIT_CARD', label: 'Credit card application' },
  { value: 'PERSONAL_LOAN', label: 'Personal loan application' },
  { value: 'HOME_LOAN', label: 'Home loan application' },
  { value: 'AUTO_LOAN', label: 'Auto loan application' },
  { value: 'OTHER', label: 'Other' },
] as const;

/**
 * Add-enquiry form. A hard enquiry is a lender's pull on your file — entered
 * by the user from their report; Credora never requests one itself.
 */
export function EnquiryForm() {
  const router = useRouter();
  const [requestedOn, setRequestedOn] = useState('');
  const [purpose, setPurpose] = useState('CREDIT_CARD');
  const [lender, setLender] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [outcome, setOutcome] = useState<ProfileActionResult | null>(null);
  const [isPending, setPending] = useState(false);

  function validate(): boolean {
    const parsed = enquiryInputSchema.safeParse({
      requestedOn,
      purpose,
      lender: lender.trim() === '' ? null : lender.trim(),
    });
    if (parsed.success) {
      setErrors({});
      return true;
    }
    const next: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const field = issue.path[0];
      if (typeof field === 'string') next[field] = issue.message;
    }
    setErrors(next);
    return false;
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!validate()) return;
    setPending(true);
    setOutcome(null);
    try {
      const result = await addEnquiryAction({
        requestedOn,
        purpose,
        lender: lender.trim() === '' ? null : lender.trim(),
      });
      setOutcome(result);
      if (result.ok) {
        setRequestedOn('');
        setLender('');
        router.refresh();
      }
    } catch {
      setOutcome({ ok: false, error: 'Something went wrong. Please try again.' });
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} noValidate>
      {outcome ? (
        outcome.ok ? (
          <Alert variant="success">{outcome.message}</Alert>
        ) : (
          <Alert variant="error">{outcome.error}</Alert>
        )
      ) : null}
      <FormField id="enquiry-date" label="Requested on" type="date" value={requestedOn} onChange={setRequestedOn} error={errors.requestedOn} autoComplete="off" disabled={isPending} />
      <SelectField id="enquiry-purpose" label="Purpose" value={purpose} onChange={setPurpose} options={ENQUIRY_PURPOSES} error={errors.purpose} disabled={isPending} />
      <FormField id="enquiry-lender" label="Lender (optional)" type="text" value={lender} onChange={setLender} error={errors.lender} autoComplete="off" required={false} disabled={isPending} />
      <SubmitButton isPending={isPending} pendingLabel="Saving…">
        Add enquiry
      </SubmitButton>
    </form>
  );
}
