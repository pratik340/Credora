'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { FormField } from '@/components/auth/FormField';
import { Alert, SubmitButton } from '@/components/auth/SubmitButton';
import { SelectField } from '@/components/app/SelectField';
import { accountInputSchema } from '@/schemas/profile';
import type { ProfileActionResult } from '@/lib/profile/action-result';
import { addAccountAction } from '@/actions/profile';

const ACCOUNT_TYPES = [
  { value: 'CREDIT_CARD', label: 'Credit card' },
  { value: 'BNPL', label: 'BNPL' },
  { value: 'PERSONAL_LOAN', label: 'Personal loan' },
  { value: 'HOME_LOAN', label: 'Home loan' },
  { value: 'AUTO_LOAN', label: 'Auto loan' },
  { value: 'CONSUMER_EMI', label: 'Consumer EMI' },
] as const;

const ACCOUNT_STATUSES = [
  { value: 'ACTIVE', label: 'Active' },
  { value: 'CLOSED', label: 'Closed' },
  { value: 'WRITTEN_OFF', label: 'Written off' },
  { value: 'SETTLED', label: 'Settled' },
] as const;

const EMPTY = { type: 'CREDIT_CARD', lender: '', creditLimit: '', currentBalance: '', openedOn: '', tenureMonths: '', monthlyEmi: '', status: 'ACTIVE' };

/** Add-account form: same Zod schema client- and server-side; money as rupee strings. */
export function AccountForm() {
  const router = useRouter();
  const [form, setForm] = useState(EMPTY);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [outcome, setOutcome] = useState<ProfileActionResult | null>(null);
  const [isPending, setPending] = useState(false);

  function set(field: keyof typeof EMPTY) {
    return (value: string) => setForm((current) => ({ ...current, [field]: value }));
  }

  function payload() {
    const trimOrNull = (value: string): string | null => (value.trim() === '' ? null : value.trim());
    const intOrNull = (value: string): number | null => (value.trim() === '' ? null : Number(value));
    return {
      type: form.type,
      lender: trimOrNull(form.lender),
      creditLimit: trimOrNull(form.creditLimit),
      currentBalance: form.currentBalance.trim() === '' ? '0' : form.currentBalance.trim(),
      openedOn: trimOrNull(form.openedOn),
      tenureMonths: intOrNull(form.tenureMonths),
      monthlyEmi: trimOrNull(form.monthlyEmi),
      status: form.status,
    };
  }

  function validate(): boolean {
    const parsed = accountInputSchema.safeParse(payload());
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
      const result = await addAccountAction(payload());
      setOutcome(result);
      if (result.ok) {
        setForm(EMPTY);
        router.refresh();
      }
    } catch {
      setOutcome({ ok: false, error: 'Something went wrong. Please try again.' });
    } finally {
      setPending(false);
    }
  }

  const isRevolving = form.type === 'CREDIT_CARD' || form.type === 'BNPL';

  return (
    <form onSubmit={handleSubmit} noValidate>
      {outcome ? (
        outcome.ok ? (
          <Alert variant="success">{outcome.message}</Alert>
        ) : (
          <Alert variant="error">{outcome.error}</Alert>
        )
      ) : null}
      <SelectField id="account-type" label="Account type" value={form.type} onChange={set('type')} options={ACCOUNT_TYPES} error={errors.type} disabled={isPending} />
      <FormField id="account-lender" label="Lender (optional)" value={form.lender} onChange={set('lender')} error={errors.lender} hint="Display name only — never card or account numbers." autoComplete="off" required={false} disabled={isPending} />
      <FormField
        id="account-limit"
        label={isRevolving ? 'Credit limit in ₹' : 'Credit limit in ₹ (optional)'}
        type="text"
        value={form.creditLimit}
        onChange={set('creditLimit')}
        error={errors.creditLimit}
        hint={isRevolving ? 'Required for cards and BNPL.' : 'Term loans have no limit.'}
        autoComplete="off"
        required={false}
        disabled={isPending}
      />
      <FormField id="account-balance" label="Current balance in ₹" type="text" value={form.currentBalance} onChange={set('currentBalance')} error={errors.currentBalance} hint="What you currently owe." autoComplete="off" disabled={isPending} />
      <FormField id="account-opened" label="Opened on (optional)" type="date" value={form.openedOn} onChange={set('openedOn')} error={errors.openedOn} hint="Used for credit age." autoComplete="off" required={false} disabled={isPending} />
      <FormField id="account-tenure" label="Tenure in months (optional)" type="number" value={form.tenureMonths} onChange={set('tenureMonths')} error={errors.tenureMonths} hint="For EMI loans." autoComplete="off" required={false} disabled={isPending} />
      <FormField id="account-emi" label="Monthly EMI in ₹ (optional)" type="text" value={form.monthlyEmi} onChange={set('monthlyEmi')} error={errors.monthlyEmi} autoComplete="off" required={false} disabled={isPending} />
      <SelectField id="account-status" label="Status" value={form.status} onChange={set('status')} options={ACCOUNT_STATUSES} error={errors.status} disabled={isPending} />
      <SubmitButton isPending={isPending} pendingLabel="Adding…">
        Add account
      </SubmitButton>
    </form>
  );
}
