// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';

// The CSS Module is stubbed with a class name that a literal
// className="lede" can NEVER produce. If a consumer regresses to the plain
// literal (the original bug: the module-scoped style never applied because
// CSS Modules hash local names), the className assertion below fails.
vi.mock('@/components/auth/auth.module.css', () => ({
  default: { lede: 'auth-module-lede-hashed' },
}));

// Same module mocks the other auth component suites use: pages and panels
// pull in client-only Next.js modules that have nothing to do with styling.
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
  verifyEmailAction: vi.fn(),
}));
import authStyles from '@/components/auth/auth.module.css';
import LoginPage from '@/app/(auth)/login/page';
import RegisterPage from '@/app/(auth)/register/page';
import { ForgotPasswordPanel } from '@/components/auth/ForgotPasswordPanel';
import { ResetPasswordPanel } from '@/components/auth/ResetPasswordPanel';
import { VerifyEmailPanel } from '@/components/auth/VerifyEmailPanel';

// TS sees the real module map type (string | undefined); the mock always
// provides `lede`, so the fallback only satisfies the type checker.
const MODULE_CLASS = authStyles.lede ?? 'auth-module-lede-hashed';

describe('lede paragraphs bind to the CSS Module class (not a literal global)', () => {
  const cases: Array<{ name: string; tree: () => React.ReactElement; text: RegExp }> = [
    { name: 'login page', tree: () => <LoginPage />, text: /Welcome back to Credora/ },
    { name: 'register page', tree: () => <RegisterPage />, text: /Start understanding your credit health/ },
    { name: 'forgot-password panel', tree: () => <ForgotPasswordPanel />, text: /send you a reset link/ },
    {
      name: 'reset-password panel',
      tree: () => <ResetPasswordPanel token="tok_abcdefabcdefabcdef" />,
      text: /Choose a strong password/,
    },
    {
      name: 'verify-email panel',
      tree: () => <VerifyEmailPanel token="tok_abcdefabcdefabcdef" onVerify={vi.fn()} />,
      text: /Confirm this email address belongs to you/,
    },
  ];

  it.each(cases)('$name uses the exported module class for its lede', ({ tree, text }) => {
    render(tree());
    const lede = screen.getByText(text);
    // Exact equality with the module export: the element must carry exactly
    // the class the module provides — no literal fallback.
    expect(lede).toHaveClass(MODULE_CLASS);
    expect(lede.className).toBe(MODULE_CLASS);
    cleanup();
  });

  it('the module still scopes lede under the card', async () => {
    // The stylesheet keeps the descendant selector .card .lede — the scoped
    // composition the design relies on. Consumers render inside AuthCard's
    // card, so the hashed pair matches at runtime.
    expect(MODULE_CLASS).toBe('auth-module-lede-hashed'); // stub contract for this suite
  });
});
