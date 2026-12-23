// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import PrivacyPage from '@/app/privacy/page';
import TermsPage from '@/app/terms/page';
import RegisterPage from '@/app/(auth)/register/page';
import { SupportContact } from '@/components/legal/SupportContact';
import { SUPPORT_CONTACT_ENV } from '@/lib/support';

/**
 * P5 PR-C UI contract: the legal pages render without authentication, the
 * registration form presents the notice BEFORE consent and blocks submission
 * without the affirmative checkbox, and the support contact never invents a
 * destination.
 */

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}));

vi.mock('@/actions/auth', () => ({
  registerAction: vi.fn(),
  requestPasswordResetAction: vi.fn(),
  resetPasswordAction: vi.fn(),
}));

import { registerAction } from '@/actions/auth';
const mockedRegister = vi.mocked(registerAction);

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  delete process.env[SUPPORT_CONTACT_ENV];
});

describe('legal pages render without authentication', () => {
  it('privacy notice: draft banner, notice content, and support contact', () => {
    render(<PrivacyPage />);
    expect(screen.getByRole('heading', { name: /privacy notice/i })).toBeInTheDocument();
    expect(screen.getByRole('note')).toHaveTextContent(/draft pending legal review/i);
    expect(screen.getByRole('heading', { name: /what we collect/i })).toBeInTheDocument();
    expect(screen.getByText(/questions, requests, and grievances/i)).toBeInTheDocument();
  });

  it('terms: draft banner and the no-promise commitment', () => {
    render(<TermsPage />);
    expect(screen.getByRole('heading', { name: /terms of use/i })).toBeInTheDocument();
    expect(screen.getByRole('note')).toHaveTextContent(/draft pending legal review/i);
    expect(screen.getByText(/what we do not promise/i)).toBeInTheDocument();
  });

  it('both pages link to each other is not required, but both name the consent surfaces', () => {
    // The registration form is the consent surface; these pages are its targets.
    render(<PrivacyPage />);
    expect(screen.getAllByText(/support team/i).length).toBeGreaterThan(0);
    cleanup();
    render(<TermsPage />);
    expect(screen.getAllByText(/support team/i).length).toBeGreaterThan(0);
  });
});

describe('support contact never invents a destination', () => {
  it('renders a real link when SUPPORT_CONTACT_URL is set', () => {
    process.env[SUPPORT_CONTACT_ENV] = 'mailto:support@credora.example';
    render(<SupportContact />);
    const link = screen.getByRole('link', { name: /contact our support team/i });
    expect(link).toHaveAttribute('href', 'mailto:support@credora.example');
  });

  it('renders an explicit not-configured state when the env var is unset', () => {
    render(<SupportContact />);
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByText(/not yet configured/i)).toBeInTheDocument();
  });
});

describe('registration consent step', () => {
  it('presents the notice and links the privacy notice and Terms BEFORE any consent', () => {
    render(<RegisterPage />);
    const notice = screen.getByText(/before you continue/i);
    expect(notice).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: /terms of use/i }),
    ).toHaveAttribute('href', '/terms');
    expect(
      screen.getByRole('link', { name: /privacy notice/i }),
    ).toHaveAttribute('href', '/privacy');
    // The checkbox is unchecked on first render — no consent by default.
    expect(screen.getByRole('checkbox', { name: /i agree/i })).not.toBeChecked();
  });

  it('blocks submission without the affirmative checkbox and never calls the action', async () => {
    const user = userEvent.setup();
    render(<RegisterPage />);
    await user.type(screen.getByLabelText('Email'), 'pavan@credora.example');
    await user.type(screen.getByLabelText('Password'), 'trustno1a1');
    await user.click(screen.getByRole('button', { name: /create account/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/accept the terms and privacy notice/i);
    expect(mockedRegister).not.toHaveBeenCalled();
  });

  it('submits acceptedTerms: true only after the user checks the box', async () => {
    mockedRegister.mockResolvedValue({ ok: true, message: 'Check your inbox.' });
    const user = userEvent.setup();
    render(<RegisterPage />);
    await user.type(screen.getByLabelText('Email'), 'pavan@credora.example');
    await user.type(screen.getByLabelText('Password'), 'trustno1a1');
    await user.click(screen.getByRole('checkbox', { name: /i agree/i }));
    await user.click(screen.getByRole('button', { name: /create account/i }));

    await screen.findByRole('status');
    expect(mockedRegister).toHaveBeenCalledWith({
      email: 'pavan@credora.example',
      password: 'trustno1a1',
      acceptedTerms: true,
    });
  });
});
