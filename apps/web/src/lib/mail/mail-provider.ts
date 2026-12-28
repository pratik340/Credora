/**
 * Environment-selected mail provider (P5 PR-A). The ONLY place production
 * wiring picks a MailSender, so the selection rule is testable in isolation:
 *
 * - development (explicitly NODE_ENV=development): the console adapter —
 *   local development keeps its token-printing workflow.
 * - everything else: a real provider must be configured. MAIL_PROVIDER=resend
 *   wires the Resend adapter (RESEND_API_KEY + EMAIL_FROM). Anything else —
 *   unset, unknown value, missing key or sender — throws MailDeliveryError
 *   at wiring time, so an unconfigured production deploy fails loudly at the
 *   auth boundary instead of showing a fake "check your inbox" success.
 */
import { ConsoleMailSender, MailDeliveryError, type MailSender, type OutgoingMail } from './mail-sender';
import { ResendMailSender } from './resend-mail-sender';
import { devMailbox } from './dev-mailbox';

/** The subset of process.env the selection reads — injectable for tests. */
export interface MailEnv {
  NODE_ENV?: string;
  MAIL_PROVIDER?: string;
  RESEND_API_KEY?: string;
  EMAIL_FROM?: string;
}

/**
 * Dev adapter with capture: exact ConsoleMailSender behavior (console output
 * unchanged, so its redaction tests keep passing) plus a mirror into the
 * in-memory dev mailbox for the authenticated retrieval route. The subclass
 * is intentional — mail-provider.test.ts asserts dev selection stays a
 * ConsoleMailSender instance.
 */
class DevCaptureMailSender extends ConsoleMailSender {
  override async send(mail: OutgoingMail): Promise<void> {
    devMailbox.capture(mail);
    await super.send(mail);
  }
}

export function mailSenderFromEnv(env: MailEnv): MailSender {
  if (env.NODE_ENV === 'development') {
    // Extends ConsoleMailSender (keeps the tested dev selection and console
    // workflow) while mirroring every send into the in-memory dev mailbox so
    // the token-bearing link can be retrieved through the authenticated
    // /api/dev-mailbox route instead of only the server console.
    return new DevCaptureMailSender();
  }
  switch (env.MAIL_PROVIDER) {
    case 'resend':
      return new ResendMailSender({
        apiKey: env.RESEND_API_KEY ?? '',
        from: env.EMAIL_FROM ?? '',
      });
    default:
      throw new MailDeliveryError(
        'UNCONFIGURED',
        'no mail provider is configured for this environment (set MAIL_PROVIDER=resend with RESEND_API_KEY and EMAIL_FROM, or run in development)',
      );
  }
}

/**
 * Maps a thrown mail failure to the one user-facing message the auth actions
 * show, or null when the error is not a mail failure (rethrown by the
 * caller). The message names the outcome and the recovery path only — never
 * the provider, the API key, or any internal detail.
 */
export function mailFailureMessage(error: unknown): string | null {
  return error instanceof MailDeliveryError
    ? 'We could not send the email right now, so this step did not complete. Please try again in a little while.'
    : null;
}
