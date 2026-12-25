'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { FormField } from '@/components/auth/FormField';
import { Alert, SubmitButton } from '@/components/auth/SubmitButton';
import { SelectField } from '@/components/app/SelectField';
import { reportCheckInputSchema } from '@/schemas/report-check';
import type { ProfileActionResult } from '@/lib/profile/action-result';
import { runReportCheckAction } from '@/actions/report-check';

/*
 * Batch 2 restyle: the module-CSS classes became Tailwind utilities on the
 * shared tokens. All state, validation, and submit behavior is unchanged —
 * including the deliberate non-blocking of inconsistent values, which the
 * engine's RC-* findings exist to flag.
 */

const FORM_CLASSES = 'flex flex-col gap-5';
const ROW_CLASSES =
  'relative m-0 flex flex-col gap-1 rounded-control border border-surface-border bg-surface-muted p-4';
const ROW_GROUP_CLASSES =
  'm-0 flex flex-col gap-1 rounded-control border border-surface-border bg-surface p-4';
const LEGEND_CLASSES = 'px-2 font-semibold text-ink-900';
const REMOVE_ROW_CLASSES =
  'absolute right-2 top-2 cursor-pointer rounded border border-surface-border bg-surface px-2.5 py-0.5 text-xs text-ink-700 transition-colors hover:border-ink-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500';
const ADD_ROW_CLASSES =
  'self-start cursor-pointer rounded-control border border-ink-400 bg-surface px-3.5 py-1.5 text-sm font-medium text-ink-700 transition-colors hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 disabled:cursor-not-allowed disabled:opacity-60';

/**
 * Structured report-data entry (locked decision A6: no file upload). Rows are
 * plain repeated fieldsets; every optional field maps '' → null (not
 * reported). Deliberately inconsistent values (a negative days-past-due, a
 * closure date on an ACTIVE account) are NOT blocked client-side — they are
 * exactly what the engine's RC-* findings flag for the user to fix.
 */

interface AccountRowState {
  id: string;
  type: string;
  status: string;
  lender: string;
  creditLimit: string;
  currentBalance: string;
  openedOn: string;
  closedOn: string;
}

interface PaymentRowState {
  key: number;
  accountId: string;
  dueOn: string;
  status: string;
  daysLate: string;
}

const ACCOUNT_TYPES = [
  { value: 'CREDIT_CARD', label: 'Credit card' },
  { value: 'PERSONAL_LOAN', label: 'Personal loan' },
  { value: 'HOME_LOAN', label: 'Home loan' },
  { value: 'AUTO_LOAN', label: 'Auto loan' },
  { value: 'CONSUMER_EMI', label: 'Consumer EMI' },
  { value: 'BNPL', label: 'BNPL' },
];

const ACCOUNT_STATUSES = [
  { value: 'ACTIVE', label: 'Active' },
  { value: 'CLOSED', label: 'Closed' },
  { value: 'WRITTEN_OFF', label: 'Written off' },
  { value: 'SETTLED', label: 'Settled' },
];

const PAYMENT_STATUSES = [
  { value: 'ON_TIME', label: 'Paid on time' },
  { value: 'LATE_30', label: 'Late by up to 30 days' },
  { value: 'LATE_60', label: 'Late by 31–60 days' },
  { value: 'LATE_90_PLUS', label: 'Late by 90+ days' },
  { value: 'MISSED', label: 'Missed' },
];

const notReported = (value: string): string | null => {
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
};

function newAccountRow(existing: AccountRowState[]): AccountRowState {
  const nextNumber = existing.reduce((max, row) => Math.max(max, Number(row.id.slice(1)) || 0), 0) + 1;
  return {
    id: `A${nextNumber}`,
    type: 'CREDIT_CARD',
    status: 'ACTIVE',
    lender: '',
    creditLimit: '',
    currentBalance: '',
    openedOn: '',
    closedOn: '',
  };
}

function AccountRowFields({
  row,
  disabled,
  onField,
  onRemove,
}: {
  row: AccountRowState;
  disabled: boolean;
  onField: (field: keyof Omit<AccountRowState, 'id'>, value: string) => void;
  onRemove: () => void;
}) {
  return (
    <fieldset className={ROW_CLASSES} disabled={disabled}>
      <legend className={LEGEND_CLASSES}>Account {row.id}</legend>
      <button type="button" className={REMOVE_ROW_CLASSES} onClick={onRemove} aria-label={`Remove account ${row.id}`}>
        Remove
      </button>
      <SelectField
        label="Type"
        value={row.type}
        onChange={(value) => onField('type', value)}
        options={ACCOUNT_TYPES}
        disabled={disabled}
      />
      <SelectField
        label="Status as shown on the report"
        value={row.status}
        onChange={(value) => onField('status', value)}
        options={ACCOUNT_STATUSES}
        disabled={disabled}
      />
      <FormField
        id={`account-${row.id}-lender`}
        label="Lender (optional)"
        type="text"
        value={row.lender}
        onChange={(value) => onField('lender', value)}
        autoComplete="off"
        required={false}
        disabled={disabled}
      />
      <FormField
        id={`account-${row.id}-limit`}
        label="Credit limit in ₹ (optional)"
        type="text"
        value={row.creditLimit}
        onChange={(value) => onField('creditLimit', value)}
        autoComplete="off"
        required={false}
        disabled={disabled}
      />
      <FormField
        id={`account-${row.id}-balance`}
        label="Current balance in ₹ (optional)"
        type="text"
        value={row.currentBalance}
        onChange={(value) => onField('currentBalance', value)}
        autoComplete="off"
        required={false}
        disabled={disabled}
      />
      <FormField
        id={`account-${row.id}-opened`}
        label="Opened on (optional)"
        type="date"
        value={row.openedOn}
        onChange={(value) => onField('openedOn', value)}
        autoComplete="off"
        required={false}
        disabled={disabled}
      />
      <FormField
        id={`account-${row.id}-closed`}
        label="Closed / settled on (optional)"
        type="date"
        value={row.closedOn}
        onChange={(value) => onField('closedOn', value)}
        autoComplete="off"
        required={false}
        disabled={disabled}
      />
    </fieldset>
  );
}

function PaymentRowFields({
  row,
  accounts,
  disabled,
  onField,
  onRemove,
}: {
  row: PaymentRowState;
  accounts: readonly { value: string; label: string }[];
  disabled: boolean;
  onField: (field: 'accountId' | 'dueOn' | 'status' | 'daysLate', value: string) => void;
  onRemove: () => void;
}) {
  return (
    <fieldset className={ROW_CLASSES} disabled={disabled}>
      <legend className={LEGEND_CLASSES}>Payment</legend>
      <button type="button" className={REMOVE_ROW_CLASSES} onClick={onRemove} aria-label="Remove this payment entry">
        Remove
      </button>
      <SelectField
        label="Account"
        value={row.accountId}
        onChange={(value) => onField('accountId', value)}
        options={accounts}
        disabled={disabled}
      />
      <FormField
        id={`payment-${row.key}-due`}
        label="Due on"
        type="date"
        value={row.dueOn}
        onChange={(value) => onField('dueOn', value)}
        autoComplete="off"
        disabled={disabled}
      />
      <SelectField
        label="How the report shows it"
        value={row.status}
        onChange={(value) => onField('status', value)}
        options={PAYMENT_STATUSES}
        disabled={disabled}
      />
      <FormField
        id={`payment-${row.key}-days-late`}
        label="Days past due (optional)"
        type="text"
        value={row.daysLate}
        onChange={(value) => onField('daysLate', value)}
        autoComplete="off"
        required={false}
        disabled={disabled}
      />
    </fieldset>
  );
}

export function ReportCheckForm() {
  const router = useRouter();
  const [reportFullName, setReportFullName] = useState('');
  const [reportDateOfBirth, setReportDateOfBirth] = useState('');
  const [profileFullName, setProfileFullName] = useState('');
  const [profileDateOfBirth, setProfileDateOfBirth] = useState('');
  const [accounts, setAccounts] = useState<AccountRowState[]>([]);
  const [payments, setPayments] = useState<PaymentRowState[]>([]);
  const [nextPaymentKey, setNextPaymentKey] = useState(1);
  const [errors, setErrors] = useState<string[]>([]);
  const [outcome, setOutcome] = useState<ProfileActionResult | null>(null);
  const [isPending, setPending] = useState(false);

  const accountOptions = accounts.map((account) => ({
    value: account.id,
    label: `Account ${account.id}${account.lender.trim() === '' ? '' : ` — ${account.lender.trim()}`}`,
  }));

  function updateAccount(id: string, field: keyof Omit<AccountRowState, 'id'>, value: string) {
    setAccounts((rows) => rows.map((row) => (row.id === id ? { ...row, [field]: value } : row)));
  }

  function removeAccount(id: string) {
    setAccounts((rows) => rows.filter((row) => row.id !== id));
    setPayments((rows) => rows.filter((row) => row.accountId !== id));
  }

  function updatePayment(key: number, field: keyof Omit<PaymentRowState, 'key'>, value: string) {
    setPayments((rows) => rows.map((row) => (row.key === key ? { ...row, [field]: value } : row)));
  }

  function addPayment() {
    setPayments((rows) => [
      ...rows,
      {
        key: nextPaymentKey,
        accountId: accounts[0]?.id ?? '',
        dueOn: '',
        status: 'ON_TIME',
        daysLate: '',
      },
    ]);
    setNextPaymentKey((key) => key + 1);
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setOutcome(null);
    const payload = {
      reportFullName: notReported(reportFullName),
      reportDateOfBirth: notReported(reportDateOfBirth),
      profileFullName: notReported(profileFullName),
      profileDateOfBirth: notReported(profileDateOfBirth),
      accounts: accounts.map((account) => ({
        id: account.id,
        type: account.type,
        status: account.status,
        lender: notReported(account.lender),
        creditLimit: notReported(account.creditLimit),
        currentBalance: notReported(account.currentBalance),
        openedOn: notReported(account.openedOn),
        closedOn: notReported(account.closedOn),
      })),
      payments: payments.map((payment) => ({
        accountId: payment.accountId,
        dueOn: payment.dueOn,
        status: payment.status,
        daysLate: notReported(payment.daysLate),
      })),
    };
    const parsed = reportCheckInputSchema.safeParse(payload);
    if (!parsed.success) {
      setErrors(parsed.error.issues.map((issue) => issue.message));
      return;
    }
    setErrors([]);
    setPending(true);
    try {
      const result = await runReportCheckAction(parsed.data);
      setOutcome(result);
      if (result.ok) router.refresh();
    } catch {
      setOutcome({ ok: false, error: 'Something went wrong. Please try again.' });
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} noValidate className={FORM_CLASSES}>
      {outcome ? (
        outcome.ok ? (
          <Alert variant="success">{outcome.message}</Alert>
        ) : (
          <Alert variant="error">{outcome.error}</Alert>
        )
      ) : null}
      {errors.length > 0 ? (
        <div role="alert" className="rounded-control border border-[#f59e0b] bg-[#fffbeb] p-3.5">
          <p>Please fix these before checking:</p>
          <ul>
            {errors.map((error) => (
              <li key={error}>{error}</li>
            ))}
          </ul>
        </div>
      ) : null}

      <fieldset className={ROW_CLASSES} disabled={isPending}>
        <legend className={LEGEND_CLASSES}>Personal details</legend>
        <p className="field-hint">
          Compare the report against your own records — both sides are asked for because Credora
          stores neither.
        </p>
        <FormField
          id="report-full-name"
          label="Name as printed on the report (optional)"
          type="text"
          value={reportFullName}
          onChange={setReportFullName}
          autoComplete="off"
          required={false}
          disabled={isPending}
        />
        <FormField
          id="report-dob"
          label="Date of birth on the report (optional)"
          type="date"
          value={reportDateOfBirth}
          onChange={setReportDateOfBirth}
          autoComplete="off"
          required={false}
          disabled={isPending}
        />
        <FormField
          id="profile-full-name"
          label="Your name (from your records, optional)"
          type="text"
          value={profileFullName}
          onChange={setProfileFullName}
          autoComplete="off"
          required={false}
          disabled={isPending}
        />
        <FormField
          id="profile-dob"
          label="Your date of birth (from your records, optional)"
          type="date"
          value={profileDateOfBirth}
          onChange={setProfileDateOfBirth}
          autoComplete="off"
          required={false}
          disabled={isPending}
        />
      </fieldset>

      <fieldset className={ROW_GROUP_CLASSES} disabled={isPending}>
        <legend className={LEGEND_CLASSES}>Accounts</legend>
        <p className="field-hint">Add each credit line exactly as the downloaded report shows it.</p>
        {accounts.map((account) => (
          <AccountRowFields
            key={account.id}
            row={account}
            disabled={isPending}
            onField={(field, value) => updateAccount(account.id, field, value)}
            onRemove={() => removeAccount(account.id)}
          />
        ))}
        <button
          type="button"
          className={ADD_ROW_CLASSES}
          onClick={() => setAccounts((rows) => [...rows, newAccountRow(rows)])}
          disabled={isPending}
        >
          Add an account
        </button>
      </fieldset>

      <fieldset className={ROW_GROUP_CLASSES} disabled={isPending}>
        <legend className={LEGEND_CLASSES}>Payment history highlights</legend>
        <p className="field-hint">
          Add the payments worth checking — especially anything shown as late or missed.
        </p>
        {payments.map((payment) => (
          <PaymentRowFields
            key={payment.key}
            row={payment}
            accounts={accountOptions}
            disabled={isPending}
            onField={(field, value) => updatePayment(payment.key, field, value)}
            onRemove={() => setPayments((rows) => rows.filter((row) => row.key !== payment.key))}
          />
        ))}
        <button type="button" className={ADD_ROW_CLASSES} onClick={addPayment} disabled={isPending || accounts.length === 0}>
          Add a payment
        </button>
        {accounts.length === 0 ? (
          <p className="field-hint">Payments attach to an account — add an account first.</p>
        ) : null}
      </fieldset>

      <SubmitButton isPending={isPending} pendingLabel="Checking…">
        Check these details
      </SubmitButton>
      <p className="field-hint">
        Nothing you type here is stored — only the findings are kept. Credora never contacts a
        credit bureau, so findings are unverified possibilities, not confirmed errors.
      </p>
    </form>
  );
}
