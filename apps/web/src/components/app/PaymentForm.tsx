'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { FormField } from '@/components/auth/FormField';
import { Alert, SubmitButton } from '@/components/auth/SubmitButton';
import { SelectField } from '@/components/app/SelectField';
import { paymentInputSchema } from '@/schemas/profile';
import type { ProfileActionResult } from '@/lib/profile/action-result';
import { addPaymentAction } from '@/actions/profile';

const PAYMENT_STATUSES = [
  { value: 'ON_TIME', label: 'Paid on time' },
  { value: 'LATE_30', label: 'Late by up to 30 days' },
  { value: 'LATE_60', label: 'Late by 31–60 days' },
  { value: 'LATE_90_PLUS', label: 'Late by 90+ days' },
  { value: 'MISSED', label: 'Missed' },
] as const;

/** Add-payment form for one of the profile's own accounts. */
export function PaymentForm({ accounts }: { accounts: readonly { value: string; label: string }[] }) {
  const router = useRouter();
  const [accountId, setAccountId] = useState(accounts[0]?.value ?? '');
  const [dueOn, setDueOn] = useState('');
  const [status, setStatus] = useState('ON_TIME');
  const [amount, setAmount] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [outcome, setOutcome] = useState<ProfileActionResult | null>(null);
  const [isPending, setPending] = useState(false);

  function validate(): boolean {
    const parsed = paymentInputSchema.safeParse({
      accountId,
      dueOn,
      status,
      daysLate: null,
      amount: amount.trim() === '' ? null : amount.trim(),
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
      const result = await addPaymentAction({
        accountId,
        dueOn,
        status,
        daysLate: null,
        amount: amount.trim() === '' ? null : amount.trim(),
      });
      setOutcome(result);
      if (result.ok) {
        setDueOn('');
        setAmount('');
        router.refresh();
      }
    } catch {
      setOutcome({ ok: false, error: 'Something went wrong. Please try again.' });
    } finally {
      setPending(false);
    }
  }

  if (accounts.length === 0) {
    return <p className="field-hint">Add an account first — payments attach to an account.</p>;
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
      <SelectField
        id="payment-account"
        label="Account"
        value={accountId}
        onChange={setAccountId}
        options={accounts}
        error={errors.accountId}
        disabled={isPending}
      />
      <FormField id="payment-due" label="Due on" type="date" value={dueOn} onChange={setDueOn} error={errors.dueOn} autoComplete="off" disabled={isPending} />
      <SelectField id="payment-status" label="How it was paid" value={status} onChange={setStatus} options={PAYMENT_STATUSES} error={errors.status} disabled={isPending} />
      <FormField id="payment-amount" label="Amount in ₹ (optional)" type="text" value={amount} onChange={setAmount} error={errors.amount} autoComplete="off" required={false} disabled={isPending} />
      <SubmitButton isPending={isPending} pendingLabel="Saving…">
        Record payment
      </SubmitButton>
    </form>
  );
}
