// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { VerifyEmailPanel } from '@/components/auth/VerifyEmailPanel';
import VerifyEmailPage from '@/app/(auth)/verify-email/page';

/**
 * Module-level mock for the server action, so page-level tests can assert
 * the render itself never consumes the token (vi.mock factories are hoisted).
 */
const mockVerifyAction = vi.hoisted(() => vi.fn());
vi.mock('@/actions/auth', () => ({ verifyEmailAction: mockVerifyAction }));

/**
 * Confirmation-gate contract (task security requirement 1): rendering with a
 * token in the URL must NOT consume it. The action runs only on click.
 */
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('verify-email confirmation gate', () => {
  it('does not call the action on render', () => {
    const onVerify = vi.fn().mockResolvedValue({ ok: true, message: 'Email verified.' });
    render(<VerifyEmailPanel token="tok_abcdefabcdefabcdef" onVerify={onVerify} />);

    expect(onVerify).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /verify my email/i })).toBeTruthy();
  });

  it('consumes the token exactly once on click', async () => {
    const onVerify = vi.fn().mockResolvedValue({ ok: true, message: 'Email verified.' });
    const user = userEvent.setup();
    render(<VerifyEmailPanel token="tok_abcdefabcdefabcdef" onVerify={onVerify} />);

    await user.click(screen.getByRole('button', { name: /verify my email/i }));

    await waitFor(() => expect(onVerify).toHaveBeenCalledTimes(1));
    expect(onVerify).toHaveBeenCalledWith('tok_abcdefabcdefabcdef');
  });

  it('shows the success state after verification', async () => {
    const onVerify = vi.fn().mockResolvedValue({ ok: true, message: 'Email verified. You can sign in now.' });
    const user = userEvent.setup();
    render(<VerifyEmailPanel token="tok_abcdefabcdefabcdef" onVerify={onVerify} />);
    await user.click(screen.getByRole('button', { name: /verify my email/i }));

    expect(await screen.findByRole('status')).toHaveTextContent(/sign in now/i);
  });

  it('shows the server error for an invalid token', async () => {
    const onVerify = vi
      .fn()
      .mockResolvedValue({ ok: false, error: 'This link is invalid, expired, or already used.' });
    const user = userEvent.setup();
    render(<VerifyEmailPanel token="tok_abcdefabcdefabcdef" onVerify={onVerify} />);
    await user.click(screen.getByRole('button', { name: /verify my email/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/invalid, expired/i);
  });

  it('guides recovery when the token is missing from the URL', () => {
    const onVerify = vi.fn();
    render(<VerifyEmailPanel token={null} onVerify={onVerify} />);

    expect(screen.getByText(/missing its verification code/i)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /verify my email/i })).toBeNull();
  });
});

describe('verify-email page (server searchParams)', () => {
  it('renders the confirmation gate for a token in the search params without consuming it', () => {
    mockVerifyAction.mockResolvedValue({ ok: true, message: 'Email verified.' });
    render(<VerifyEmailPage searchParams={{ token: 'tok_abcdefabcdefabcdef' }} />);

    expect(mockVerifyAction).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /verify my email/i })).toBeTruthy();
  });

  it('renders the recovery state when the token is missing (empty or array-valued)', () => {
    const { container: empty } = render(<VerifyEmailPage searchParams={{}} />);
    expect(empty.textContent).toMatch(/missing its verification code/i);

    cleanup();

    const { container: arrayToken } = render(
      <VerifyEmailPage searchParams={{ token: ['tok_a', 'tok_b'] }} />,
    );
    expect(arrayToken.textContent).toMatch(/missing its verification code/i);
  });

  it('renders identically to the panel for the same token (server/client consistency)', () => {
    const { container: fromPage, unmount: unmountPage } = render(
      <VerifyEmailPage searchParams={{ token: 'tok_abcdefabcdefabcdef' }} />,
    );
    const pageHtml = fromPage.innerHTML; // capture BEFORE unmount empties the container
    unmountPage();
    const { container: fromPanel } = render(
      <VerifyEmailPanel token="tok_abcdefabcdefabcdef" />,
    );

    expect(pageHtml).toBe(fromPanel.innerHTML);
  });
});
