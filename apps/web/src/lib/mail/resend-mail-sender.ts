/**
 * Production Resend adapter (P5 PR-A): the real MailSender behind the
 * blueprint rev 3 transactional-email boundary. Selected only when the
 * environment explicitly sets MAIL_PROVIDER=resend — see mail-provider.ts.
 *
 * Security contract:
 * - The API key is read from configuration (RESEND_API_KEY) and is never
 *   logged, never embedded in an error message, and never sent anywhere but
 *   the Resend authorization header.
 * - Token-bearing links go into the email body only. Log lines name the mail
 *   kind and recipient, never the URL — the same redaction rule the dev
 *   console adapter enforces outside development.
 * - Provider failures throw MailDeliveryError with the HTTP status alone;
 *   raw response bodies are not echoed (they may echo user content).
 */
import {
  MailDeliveryError,
  type MailSender,
  type OutgoingMail,
} from './mail-sender';
import { logEvent } from '../logging/logger';

/** Minimal fetch shape we depend on — injectable for tests. */
export type FetchLike = (url: string, init: {
  method: string;
  headers: Record<string, string>;
  body: string;
}) => Promise<{ ok: boolean; status: number }>;

export interface ResendMailSenderConfig {
  apiKey: string;
  /** Explicitly configured sender, e.g. "Credora <no-reply@credora.in>". */
  from: string;
  /** Override for tests; defaults to the Resend API base URL. */
  baseUrl?: string;
  /** Override for tests; defaults to global fetch. */
  fetchImpl?: FetchLike;
}

interface MailContent {
  subject: string;
  text: string;
  html: string;
}

const RESEND_API_BASE_URL = 'https://api.resend.com';
const BARE_ADDRESS = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DISPLAY_NAME_FORM = /^(.+?) <([^<>\s]+@[^\s@]+\.[^\s@]+)>$/;

/**
 * EMAIL_FROM accepts either "name@domain" or the display-name form
 * "Credora <name@domain>" (the form .env.example documents); anything else
 * fails configuration validation before any network call.
 */
function validatedSender(raw: string): string {
  if (BARE_ADDRESS.test(raw)) return raw;
  const display = DISPLAY_NAME_FORM.exec(raw);
  if (display && BARE_ADDRESS.test(display[2] ?? '')) return raw;
  throw new MailDeliveryError(
    'UNCONFIGURED',
    'EMAIL_FROM is not a valid sender address (use "name@domain" or "Name <name@domain>")',
  );
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Plain-language email bodies. Copy discipline matches the app: no score
 * guarantees, no bureau claims, and the action link is the only call to
 * action. Links are built by the auth service and carry the raw token —
 * they belong in mail bodies and nowhere else.
 */
function contentFor(mail: OutgoingMail): MailContent {
  switch (mail.kind) {
    case 'verify': {
      const text = `Welcome to Credora.\n\nConfirm this email address to activate your account:\n${mail.verificationUrl}\n\nThis link expires in 24 hours. If you did not create a Credora account, you can ignore this email.`;
      const html = `<p>Welcome to Credora.</p><p><a href="${escapeHtml(mail.verificationUrl)}">Confirm this email address</a> to activate your account.</p><p>This link expires in 24 hours. If you did not create a Credora account, you can ignore this email.</p>`;
      return { subject: 'Verify your email — Credora', text, html };
    }
    case 'reset': {
      const text = `A password reset was requested for your Credora account.\n\nChoose a new password:\n${mail.resetUrl}\n\nThis link expires in 1 hour. If you did not request a reset, you can ignore this email — your current password keeps working.`;
      const html = `<p>A password reset was requested for your Credora account.</p><p><a href="${escapeHtml(mail.resetUrl)}">Choose a new password</a>.</p><p>This link expires in 1 hour. If you did not request a reset, you can ignore this email — your current password keeps working.</p>`;
      return { subject: 'Reset your password — Credora', text, html };
    }
    case 'already-registered': {
      const text = `Someone tried to register with this email address, but a Credora account already exists. If this was you, sign in instead, or use "Forgot password" if you cannot remember your password.`;
      const html = `<p>Someone tried to register with this email address, but a Credora account already exists.</p><p>If this was you, sign in instead, or use "Forgot password" if you cannot remember your password.</p>`;
      return { subject: 'You already have a Credora account', text, html };
    }
  }
}

export class ResendMailSender implements MailSender {
  private readonly apiKey: string;
  private readonly from: string;
  private readonly baseUrl: string;
  private readonly fetchImpl: FetchLike;

  constructor(config: ResendMailSenderConfig) {
    const apiKey = config.apiKey.trim();
    if (apiKey === '') {
      throw new MailDeliveryError('UNCONFIGURED', 'RESEND_API_KEY is not set');
    }
    const from = validatedSender(config.from.trim());
    this.apiKey = apiKey;
    this.from = from;
    this.baseUrl = (config.baseUrl ?? RESEND_API_BASE_URL).replace(/\/$/, '');
    this.fetchImpl = config.fetchImpl ?? fetch;
  }

  async send(mail: OutgoingMail): Promise<void> {
    const { subject, text, html } = contentFor(mail);
    let response: { ok: boolean; status: number };
    try {
      response = await this.fetchImpl(`${this.baseUrl}/emails`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ from: this.from, to: [mail.to], subject, text, html }),
      });
    } catch {
      // Network/DNS failure reaching the provider — status unknown, so the
      // mail may or may not have gone out; either way the caller must treat
      // it as NOT sent and fail explicitly.
      throw new MailDeliveryError('PROVIDER', 'could not reach the email provider');
    }
    if (!response.ok) {
      // Status only — never the response body, which can echo mail content.
      throw new MailDeliveryError('PROVIDER', `provider returned HTTP ${response.status}`);
    }
    // Redacted success event: mail kind and delivery status only — no
    // recipient address, no token-bearing URL, no key, no response body.
    const label = mail.kind === 'already-registered' ? 'already-registered' : mail.kind;
    logEvent('mail_dispatched_via_resend', { label });
  }
}
