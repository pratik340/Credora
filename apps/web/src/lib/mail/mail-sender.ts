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

/** Dev adapter: prints the mail to the server console. No network, no vendor. */
export class ConsoleMailSender implements MailSender {
  async send(mail: OutgoingMail): Promise<void> {
    switch (mail.kind) {
      case 'verify':
        console.log(`[mail:verify] to=${mail.to} — verify your email: ${mail.verificationUrl}`);
        break;
      case 'reset':
        console.log(`[mail:reset] to=${mail.to} — reset your password: ${mail.resetUrl}`);
        break;
      case 'already-registered':
        console.log(`[mail:already-registered] to=${mail.to} — account already exists notice`);
        break;
    }
  }
}
