/**
 * Transactional email boundary (blueprint rev 3): one MailSender interface
 * owned by the app; the provider adapter sits behind it and swaps in one file.
 * No real vendor in Phase 0 — the dev adapter logs to the server console.
 */

export interface VerificationMail {
  kind: 'verify';
  to: string;
  verificationUrl: string;
}

export interface ResetMail {
  kind: 'reset';
  to: string;
  resetUrl: string;
}

export interface AlreadyRegisteredMail {
  kind: 'already-registered';
  to: string;
}

export type OutgoingMail = VerificationMail | ResetMail | AlreadyRegisteredMail;

export interface MailSender {
  send(mail: OutgoingMail): Promise<void>;
}

/**
 * Dev adapter: prints the mail to the server console. No network, no vendor.
 * Token-bearing URLs are emitted ONLY in explicit development mode (task
 * security requirement 2): in every other environment — production, test, or
 * any unset/other NODE_ENV — the adapter logs a redacted event line, so even
 * an accidentally-wired dev adapter can never leak a raw token into logs.
 */
export class ConsoleMailSender implements MailSender {
  async send(mail: OutgoingMail): Promise<void> {
    const dev = process.env.NODE_ENV === 'development';
    switch (mail.kind) {
      case 'verify':
        if (dev) {
          console.log(`[mail:verify] to=${mail.to} — verify your email: ${mail.verificationUrl}`);
        } else {
          console.log(`[mail:verify] to=${mail.to} — verification email dispatched (link not logged)`);
        }
        break;
      case 'reset':
        if (dev) {
          console.log(`[mail:reset] to=${mail.to} — reset your password: ${mail.resetUrl}`);
        } else {
          console.log(`[mail:reset] to=${mail.to} — reset email dispatched (link not logged)`);
        }
        break;
      case 'already-registered':
        console.log(`[mail:already-registered] to=${mail.to} — account already exists notice`);
        break;
    }
  }
}
