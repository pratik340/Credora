import { describe, expect, it } from 'vitest';
import { ConsoleMailSender, MailDeliveryError } from '../mail-sender';
import { ResendMailSender } from '../resend-mail-sender';
import { mailFailureMessage, mailSenderFromEnv } from '../mail-provider';

describe('mailSenderFromEnv selection', () => {
  it('keeps the console adapter in explicit development, even with MAIL_PROVIDER set', () => {
    const sender = mailSenderFromEnv({
      NODE_ENV: 'development',
      MAIL_PROVIDER: 'resend',
      RESEND_API_KEY: 're_x',
      EMAIL_FROM: 'no-reply@credora.example',
    });
    expect(sender).toBeInstanceOf(ConsoleMailSender);
  });

  it('wires Resend in production when MAIL_PROVIDER=resend with key and sender', () => {
    const sender = mailSenderFromEnv({
      NODE_ENV: 'production',
      MAIL_PROVIDER: 'resend',
      RESEND_API_KEY: 're_test-key-not-real',
      EMAIL_FROM: 'no-reply@credora.example',
    });
    expect(sender).toBeInstanceOf(ResendMailSender);
  });

  it('wires Resend under any non-development NODE_ENV when configured (test, staging, unset)', () => {
    for (const NODE_ENV of ['test', 'staging', '']) {
      const sender = mailSenderFromEnv({
        NODE_ENV,
        MAIL_PROVIDER: 'resend',
        RESEND_API_KEY: 're_test-key-not-real',
        EMAIL_FROM: 'no-reply@credora.example',
      });
      expect(sender).toBeInstanceOf(ResendMailSender);
    }
  });

  it.each([
    ['unset provider', { NODE_ENV: 'production' }],
    ['unknown provider', { NODE_ENV: 'production', MAIL_PROVIDER: 'sendgrid' }],
    ['missing api key', { NODE_ENV: 'production', MAIL_PROVIDER: 'resend', EMAIL_FROM: 'no-reply@credora.example' }],
    ['missing sender', { NODE_ENV: 'production', MAIL_PROVIDER: 'resend', RESEND_API_KEY: 're_x' }],
    ['blank api key', { NODE_ENV: 'production', MAIL_PROVIDER: 'resend', RESEND_API_KEY: '  ', EMAIL_FROM: 'no-reply@credora.example' }],
  ])('throws an explicit UNCONFIGURED error in production with %s (never a fake-success mailer)', (_label, env) => {
    expect(() => mailSenderFromEnv(env)).toThrow(MailDeliveryError);
    try {
      mailSenderFromEnv(env);
    } catch (error) {
      expect((error as MailDeliveryError).reason).toBe('UNCONFIGURED');
    }
  });
});

describe('mailFailureMessage mapping', () => {
  it('maps a MailDeliveryError to a user-safe message with no internals', () => {
    const message = mailFailureMessage(
      new MailDeliveryError('UNCONFIGURED', 'RESEND_API_KEY=re_secret-key-not-real at https://api.resend.com'),
    );
    expect(message).not.toBeNull();
    expect(message).not.toContain('re_secret-key-not-real');
    expect(message).not.toContain('resend.com');
    // Exact wording (review fix): clear retry-later, no support reference —
    // this app has no configured support URL or inbox to point at.
    expect(message).toBe(
      'We could not send the email right now, so this step did not complete. Please try again in a little while.',
    );
    expect(message).not.toMatch(/support/i);
  });

  it('returns null for any other error so the caller can rethrow it', () => {
    expect(mailFailureMessage(new Error('something else'))).toBeNull();
    expect(mailFailureMessage(undefined)).toBeNull();
  });
});
