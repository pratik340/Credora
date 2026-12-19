import { afterEach, describe, expect, it, vi } from 'vitest';
import { ConsoleMailSender } from '../mail-sender';

/**
 * Task security requirement 2: token-bearing URLs must never reach logs in
 * production. The dev console adapter therefore redacts them outside
 * development — asserted here with a spied console.
 */
function mail(kind: 'verify' | 'reset') {
  return kind === 'verify'
    ? { kind: 'verify' as const, to: 'pavan@credora.example', verificationUrl: 'https://credora.test/verify-email?token=SECRET-TOKEN' }
    : { kind: 'reset' as const, to: 'pavan@credora.example', resetUrl: 'https://credora.test/reset-password?token=SECRET-TOKEN' };
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('ConsoleMailSender token redaction', () => {
  it('logs the full URL in development (dev adapter contract)', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    await new ConsoleMailSender().send(mail('verify'));

    expect(log).toHaveBeenCalledWith(expect.stringContaining('SECRET-TOKEN'));
  });

  it('redacts token-bearing URLs in production', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const sender = new ConsoleMailSender();

    await sender.send(mail('verify'));
    await sender.send(mail('reset'));

    const output = log.mock.calls.map((call) => String(call[0])).join('\n');
    expect(output).not.toContain('SECRET-TOKEN');
    expect(output).toContain('verification email dispatched');
    expect(output).toContain('reset email dispatched');
  });
});
