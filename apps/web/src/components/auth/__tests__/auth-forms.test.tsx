// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { expectNoAxeViolations } from '@/testing/axe';
import RegisterPage from '@/app/(auth)/register/page';
import LoginPage from '@/app/(auth)/login/page';
import { ForgotPasswordPanel } from '@/components/auth/ForgotPasswordPanel';
import {
  ResetPasswordPanel,
  ResetPasswordMissingToken,
} from '@/components/auth/ResetPasswordPanel';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));

vi.mock('next-auth/react', () => ({
  signIn: vi.fn(),
}));

vi.mock('@/actions/auth', () => ({
  registerAction: vi.fn(),
  requestPasswordResetAction: vi.fn(),
  resetPasswordAction: vi.fn(),
}));

import { signIn } from 'next-auth/react';
import {
  registerAction,
  requestPasswordResetAction,
  resetPasswordAction,
} from '@/actions/auth';

const mockedSignIn = vi.mocked(signIn);

const mockedRegister = vi.mocked(registerAction);
const mockedRequestReset = vi.mocked(requestPasswordResetAction);
const mockedReset = vi.mocked(resetPasswordAction);

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const VALID_PASSWORD = 'trustno1a1';

describe('register form', () => {
  /** Fill the form and tick the consent checkbox — the affirmative act (P5). */
  async function fillRegisterForm(user: ReturnType<typeof userEvent.setup>): Promise<void> {
    await user.type(screen.getByLabelText('Email'), 'pavan@credora.example');
    await user.type(screen.getByLabelText('Password'), VALID_PASSWORD);
    await user.click(screen.getByRole('checkbox', { name: /i agree/i }));
  }

  it('blocks submission with field-level errors for invalid input', async () => {
    const user = userEvent.setup();
    render(<RegisterPage />);
    await user.click(screen.getByRole('button', { name: /create account/i }));

    expect(await screen.findAllByRole('alert')).toHaveLength(3); // email + password + consent
    expect(mockedRegister).not.toHaveBeenCalled();
  });

  it('shows the success state on a successful action', async () => {
    mockedRegister.mockResolvedValue({ ok: true, message: 'Check your inbox.' });
    const user = userEvent.setup();
    render(<RegisterPage />);
    await fillRegisterForm(user);
    await user.click(screen.getByRole('button', { name: /create account/i }));

    expect(await screen.findByRole('status')).toHaveTextContent('Check your inbox.');
    expect(mockedRegister).toHaveBeenCalledWith({
      email: 'pavan@credora.example',
      password: VALID_PASSWORD,
      acceptedTerms: true,
    });
  });

  it('renders the server error through the alert on failure', async () => {
    mockedRegister.mockResolvedValue({ ok: false, error: 'Too many attempts.' });
    const user = userEvent.setup();
    render(<RegisterPage />);
    await fillRegisterForm(user);
    await user.click(screen.getByRole('button', { name: /create account/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Too many attempts.');
  });

  it('shows a safe generic error and restores pending state when the action rejects', async () => {
    mockedRegister.mockRejectedValue(new Error('read ECONNREFUSED 10.0.0.1:5432 — secret server details'));
    const user = userEvent.setup();
    render(<RegisterPage />);
    await fillRegisterForm(user);
    await user.click(screen.getByRole('button', { name: /create account/i }));

    const alert = await screen.findByRole('alert');
    // Safe generic message only — no leaked host, port, or error internals.
    expect(alert).toHaveTextContent(/something went wrong/i);
    expect(alert).not.toHaveTextContent(/ECONNREFUSED|10\.0\.0\.1|5432/i);
    // The pending state was restored: the submit button is enabled again.
    expect(screen.getByRole('button', { name: /create account/i })).toBeEnabled();
  });
});

describe('login form', () => {
  it('renders the static verification hint and submits credentials', async () => {
    mockedSignIn.mockResolvedValue({ error: undefined, ok: true, status: 200, url: '' } as never);
    const user = userEvent.setup();
    render(<LoginPage />);

    expect(
      screen.getByText(/Emails must be verified before you can sign in/i),
    ).toBeInTheDocument();

    await user.type(screen.getByLabelText('Email'), 'pavan@credora.example');
    await user.type(screen.getByLabelText('Password'), VALID_PASSWORD);
    await user.click(screen.getByRole('button', { name: /sign in/i }));

    await waitFor(() =>
      expect(mockedSignIn).toHaveBeenCalledWith(
        'credentials',
        expect.objectContaining({ email: 'pavan@credora.example', redirect: false }),
      ),
    );
  });

  it('shows the single generic error on a failed sign-in', async () => {
    // Same response shape regardless of wrong-password vs unknown-account —
    // the UI collapses every failure into one generic message.
    mockedSignIn.mockResolvedValue({ error: 'CredentialsSignin', ok: false, status: 401, url: '' } as never);
    const user = userEvent.setup();
    render(<LoginPage />);
    await user.type(screen.getByLabelText('Email'), 'someone@credora.example');
    await user.type(screen.getByLabelText('Password'), VALID_PASSWORD);
    await user.click(screen.getByRole('button', { name: /sign in/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/Incorrect email or password/i);
  });

  it('blocks submission with a field-level error for a malformed email', async () => {
    const user = userEvent.setup();
    render(<LoginPage />);
    await user.type(screen.getByLabelText('Email'), 'not-an-email');
    await user.type(screen.getByLabelText('Password'), VALID_PASSWORD);
    await user.click(screen.getByRole('button', { name: /sign in/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/valid email/i);
    expect(mockedSignIn).not.toHaveBeenCalled();
  });
});

describe('pre-hydration credential-in-URL guard', () => {
  // Server HTML is exactly what a browser holds before React hydrates. The
  // forms have no explicit method/action, so a native submission would default
  // to GET with credentials in the URL. The guard keeps every control disabled
  // in that markup, so no enabled control exists to submit — and after
  // hydration the same submit path runs through preventDefault + next-auth
  // POST (never the URL).
  const expectNoEnabledCredentialsControl = (html: string, inputCount: number) => {
    const submit = html.match(/<button[^>]*type="submit"[^>]*>/);
    expect(submit).not.toBeNull();
    expect(submit?.[0]).toContain('disabled');

    const inputs = html.match(/<input[^>]*>/g) ?? [];
    expect(inputs.length).toBe(inputCount);
    for (const input of inputs) expect(input).toContain('disabled');
  };

  it('login: the pre-hydration markup cannot submit credentials natively', () => {
    expectNoEnabledCredentialsControl(renderToStaticMarkup(<LoginPage />), 2);
  });

  it('register: the pre-hydration markup cannot submit credentials natively', () => {
    // email + password + the consent checkbox (P5) — every one disabled.
    expectNoEnabledCredentialsControl(renderToStaticMarkup(<RegisterPage />), 3);
  });

  it('login: hydrated submission still signs in and never puts credentials in the URL', async () => {
    mockedSignIn.mockResolvedValue({ error: undefined, ok: true, status: 200, url: '' } as never);
    const user = userEvent.setup();
    render(<LoginPage />);

    expect(screen.getByRole('button', { name: /sign in/i })).toBeEnabled();
    await user.type(screen.getByLabelText('Email'), 'pavan@credora.example');
    await user.type(screen.getByLabelText('Password'), VALID_PASSWORD);
    await user.click(screen.getByRole('button', { name: /sign in/i }));

    await waitFor(() => expect(mockedSignIn).toHaveBeenCalled());
    expect(mockedSignIn).toHaveBeenCalledWith(
      'credentials',
      expect.objectContaining({ email: 'pavan@credora.example', password: VALID_PASSWORD }),
    );
    expect(window.location.search).toBe('');
  });

  it('register: hydrated submission still works and never puts credentials in the URL', async () => {
    mockedRegister.mockResolvedValue({ ok: true, message: 'Check your inbox.' });
    const user = userEvent.setup();
    render(<RegisterPage />);

    expect(screen.getByRole('button', { name: /create account/i })).toBeEnabled();
    await user.type(screen.getByLabelText('Email'), 'pavan@credora.example');
    await user.type(screen.getByLabelText('Password'), VALID_PASSWORD);
    await user.click(screen.getByRole('checkbox', { name: /i agree/i }));
    await user.click(screen.getByRole('button', { name: /create account/i }));

    await waitFor(() =>
      expect(mockedRegister).toHaveBeenCalledWith({
        email: 'pavan@credora.example',
        password: VALID_PASSWORD,
        acceptedTerms: true,
      }),
    );
    expect(window.location.search).toBe('');
  });
});

describe('forgot-password panel', () => {
  it('submits a valid email and shows the generic success message', async () => {
    mockedRequestReset.mockResolvedValue({
      ok: true,
      message: 'If that email is registered, a reset link is on its way.',
    });
    const user = userEvent.setup();
    render(<ForgotPasswordPanel />);
    await user.type(screen.getByLabelText('Email'), 'pavan@credora.example');
    await user.click(screen.getByRole('button', { name: /send reset link/i }));

    expect(await screen.findByRole('status')).toHaveTextContent(
      /reset link is on its way/i,
    );
  });

  it('rejects a malformed email inline without calling the action', async () => {
    const user = userEvent.setup();
    render(<ForgotPasswordPanel />);
    await user.type(screen.getByLabelText('Email'), 'not-an-email');
    await user.click(screen.getByRole('button', { name: /send reset link/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/valid email/i);
    expect(mockedRequestReset).not.toHaveBeenCalled();
  });

  it('shows a safe generic error and restores pending state when the action throws', async () => {
    mockedRequestReset.mockRejectedValue(new Error('read ECONNREFUSED 10.0.0.1:5432 — secret server details'));
    const user = userEvent.setup();
    render(<ForgotPasswordPanel />);
    await user.type(screen.getByLabelText('Email'), 'pavan@credora.example');
    await user.click(screen.getByRole('button', { name: /send reset link/i }));

    const alert = await screen.findByRole('alert');
    // Safe generic message only — no leaked host, port, or error internals.
    expect(alert).toHaveTextContent(/something went wrong/i);
    expect(alert).not.toHaveTextContent(/ECONNREFUSED|10\.0\.0\.1|5432/i);
    // The pending state was restored: the submit button is enabled again.
    expect(screen.getByRole('button', { name: /send reset link/i })).toBeEnabled();
  });
});

describe('reset-password panel', () => {
  it('guides recovery when the token is missing', () => {
    render(<ResetPasswordMissingToken />);
    expect(screen.getByText(/missing its reset code/i)).toBeInTheDocument();
    expect(screen.queryByLabelText('New password')).toBeNull();
  });

  it('blocks the submit with a field-level policy error', async () => {
    const user = userEvent.setup();
    render(<ResetPasswordPanel token="tok_abcdefabcdefabcdef" />);
    await user.type(screen.getByLabelText('New password'), 'short');
    await user.click(screen.getByRole('button', { name: /update password/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/at least 8 characters/i);
    expect(mockedReset).not.toHaveBeenCalled();
  });

  it('succeeds and offers the sign-in link', async () => {
    mockedReset.mockResolvedValue({ ok: true, message: 'Password updated.' });
    const user = userEvent.setup();
    render(<ResetPasswordPanel token="tok_abcdefabcdefabcdef" />);
    await user.type(screen.getByLabelText('New password'), VALID_PASSWORD);
    await user.click(screen.getByRole('button', { name: /update password/i }));

    expect(await screen.findByRole('status')).toHaveTextContent('Password updated.');
    expect(mockedReset).toHaveBeenCalledWith({
      token: 'tok_abcdefabcdefabcdef',
      newPassword: VALID_PASSWORD,
    });
  });

  it('shows a safe generic error and restores pending state when the action rejects', async () => {
    mockedReset.mockRejectedValue(new Error('read ECONNREFUSED 10.0.0.1:5432 — secret server details'));
    const user = userEvent.setup();
    render(<ResetPasswordPanel token="tok_abcdefabcdefabcdef" />);
    await user.type(screen.getByLabelText('New password'), VALID_PASSWORD);
    await user.click(screen.getByRole('button', { name: /update password/i }));

    const alert = await screen.findByRole('alert');
    // Safe generic message only — no leaked host, port, or error internals.
    expect(alert).toHaveTextContent(/something went wrong/i);
    expect(alert).not.toHaveTextContent(/ECONNREFUSED|10\.0\.0\.1|5432/i);
    // The pending state was restored: the submit button is enabled again.
    expect(screen.getByRole('button', { name: /update password/i })).toBeEnabled();
  });
});

describe('auth forms accessibility (jest-axe)', () => {
  it('register page has zero axe violations', async () => {
    const { container } = render(<RegisterPage />);
    await expectNoAxeViolations(container);
  });

  it('login page has zero axe violations', async () => {
    const { container } = render(<LoginPage />);
    await expectNoAxeViolations(container);
  });

  it('forgot-password panel has zero axe violations', async () => {
    const { container } = render(<ForgotPasswordPanel />);
    await expectNoAxeViolations(container);
  });
});
