import { afterEach, describe, expect, it, vi } from 'vitest';
import { MailDeliveryError } from '../mail-sender';
import { ResendMailSender, type FetchLike } from '../resend-mail-sender';

/**
 * The Resend adapter is mocked at the provider boundary: an injected FetchLike
 * stands in for the network. No test here talks to the real API.
 *
 * The TOKEN in these URLs stands in for a real single-use email token —
 * several tests assert it can never reach logs or error messages.
 */

const VERIFY_URL = 'https://credora.test/verify-email?token=SECRET-TOKEN';
const RESET_URL = 'https://credora.test/reset-password?token=SECRET-TOKEN';

const VALID_CONFIG = {
  apiKey: 're_test-key-not-real',
  from: 'Credora <no-reply@credora.example>',
  baseUrl: 'https://resend.test/v1',
};

type FetchCall = { url: string; init: { method: string; headers: Record<string, string>; body: string } };

function okFetch(): { calls: FetchCall[]; impl: FetchLike } {
  const calls: FetchCall[] = [];
  const impl: FetchLike = async (url, init) => {
    calls.push({ url, init });
    return { ok: true, status: 200 };
  };
  return { calls, impl };
}

function senders(mail: { kind: 'verify' | 'reset' | 'already-registered'; to: string }) {
  if (mail.kind === 'verify') return { kind: 'verify' as const, to: mail.to, verificationUrl: VERIFY_URL };
  if (mail.kind === 'reset') return { kind: 'reset' as const, to: mail.to, resetUrl: RESET_URL };
  return { kind: 'already-registered' as const, to: mail.to };
}

/** Parsed JSON body of the first captured fetch call. */
function requestBody(calls: FetchCall[]): Record<string, unknown> {
  const call = calls[0];
  if (!call) throw new Error('expected at least one fetch call');
  return JSON.parse(call.init.body) as Record<string, unknown>;
}

/**
 * Capture stdout while `run` executes — the adapter's dispatch event goes
 * through the structured logger (JSON lines to stdout), not raw console.
 */
function captureStdout(run: () => Promise<void>): Promise<string[]> {
  const lines: string[] = [];
  const write = vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
    lines.push(String(chunk));
    return true;
  });
  return run().finally(() => write.mockRestore()).then(() => lines);
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('ResendMailSender dispatch', () => {
  it('sends the verification email with provider auth, recipient, and the verify link', async () => {
    const { calls, impl } = okFetch();
    const sender = new ResendMailSender({ ...VALID_CONFIG, fetchImpl: impl });

    await sender.send({ kind: 'verify', to: 'pavan@credora.example', verificationUrl: VERIFY_URL });

    expect(calls).toHaveLength(1);
    const call = calls[0];
    if (!call) throw new Error('expected one fetch call');
    expect(call.url).toBe('https://resend.test/v1/emails');
    expect(call.init.method).toBe('POST');
    expect(call.init.headers.Authorization).toBe(`Bearer ${VALID_CONFIG.apiKey}`);
    expect(call.init.headers['Content-Type']).toBe('application/json');
    const body = requestBody(calls);
    expect(body.from).toBe(VALID_CONFIG.from);
    expect(body.to).toEqual(['pavan@credora.example']);
    expect(body.subject).toContain('Verify your email');
    expect(String(body.text)).toContain(VERIFY_URL);
    expect(String(body.html)).toContain(VERIFY_URL);
  });

  it('sends the reset email with the reset link', async () => {
    const { calls, impl } = okFetch();
    const sender = new ResendMailSender({ ...VALID_CONFIG, fetchImpl: impl });

    await sender.send({ kind: 'reset', to: 'pavan@credora.example', resetUrl: RESET_URL });

    const body = requestBody(calls);
    expect(body.subject).toContain('Reset your password');
    expect(String(body.text)).toContain(RESET_URL);
    expect(String(body.html)).toContain(RESET_URL);
  });

  it('sends a link-free already-registered notice', async () => {
    const { calls, impl } = okFetch();
    const sender = new ResendMailSender({ ...VALID_CONFIG, fetchImpl: impl });

    await sender.send({ kind: 'already-registered', to: 'pavan@credora.example' });

    const body = requestBody(calls);
    expect(String(body.text)).not.toContain('token=');
    expect(String(body.html)).not.toContain('token=');
  });
});

describe('ResendMailSender failure semantics', () => {
  it('throws an explicit PROVIDER error on a provider rejection', async () => {
    const impl: FetchLike = async () => ({ ok: false, status: 422 });
    const sender = new ResendMailSender({ ...VALID_CONFIG, fetchImpl: impl });

    const failure = sender.send(senders({ kind: 'verify', to: 'pavan@credora.example' }));
    await expect(failure).rejects.toBeInstanceOf(MailDeliveryError);
    await failure.catch((error: MailDeliveryError) => {
      expect(error.reason).toBe('PROVIDER');
    });
  });

  it('throws an explicit PROVIDER error when the provider is unreachable', async () => {
    const impl: FetchLike = async () => {
      throw new Error('ECONNREFUSED — internal detail must not propagate');
    };
    const sender = new ResendMailSender({ ...VALID_CONFIG, fetchImpl: impl });

    const failure = sender.send(senders({ kind: 'reset', to: 'pavan@credora.example' }));
    await expect(failure).rejects.toBeInstanceOf(MailDeliveryError);
    await failure.catch((error: MailDeliveryError) => {
      expect(error.reason).toBe('PROVIDER');
    });
  });

  it('leaks no API key and no token URL through the thrown error', async () => {
    const impl: FetchLike = async () => ({ ok: false, status: 500 });
    const sender = new ResendMailSender({ ...VALID_CONFIG, fetchImpl: impl });

    await sender.send(senders({ kind: 'verify', to: 'pavan@credora.example' })).catch((error: Error) => {
      const text = `${error.message}`;
      expect(text).not.toContain(VALID_CONFIG.apiKey);
      expect(text).not.toContain('SECRET-TOKEN');
    });
  });

  it('never logs the token-bearing link, even on success', async () => {
    const { impl } = okFetch();
    const sender = new ResendMailSender({ ...VALID_CONFIG, fetchImpl: impl });

    const output = await captureStdout(async () => {
      await sender.send(senders({ kind: 'verify', to: 'pavan@credora.example' }));
      await sender.send(senders({ kind: 'reset', to: 'pavan@credora.example' }));
    });

    expect(output.join('\n')).not.toContain('SECRET-TOKEN');
    expect(output.join('\n')).toContain('mail_dispatched_via_resend');
  });

  it('never logs the recipient email address on successful delivery', async () => {
    const { impl } = okFetch();
    const sender = new ResendMailSender({ ...VALID_CONFIG, fetchImpl: impl });

    const output = await captureStdout(async () => {
      await sender.send(senders({ kind: 'verify', to: 'pavan@credora.example' }));
    });

    const text = output.join('\n');
    expect(text).not.toContain('pavan@credora.example');
    expect(text).not.toContain('credora.example');
    expect(text).not.toContain(VERIFY_URL);
  });

  it('emits a valid JSON-lines dispatch event carrying the label only', async () => {
    const { impl } = okFetch();
    const sender = new ResendMailSender({ ...VALID_CONFIG, fetchImpl: impl });

    const output = await captureStdout(async () => {
      await sender.send(senders({ kind: 'verify', to: 'pavan@credora.example' }));
    });

    expect(output).toHaveLength(1);
    const event = JSON.parse(output[0] ?? '') as Record<string, unknown>;
    expect(event.event).toBe('mail_dispatched_via_resend');
    expect(event.level).toBe('info');
    expect(event.label).toBe('verify');
    expect(JSON.stringify(event)).not.toContain('SECRET-TOKEN');
  });
});

describe('ResendMailSender configuration validation', () => {
  it('rejects a missing API key as UNCONFIGURED before any network call', () => {
    const { calls, impl } = okFetch();
    expect(
      () => new ResendMailSender({ ...VALID_CONFIG, apiKey: '', fetchImpl: impl }),
    ).toThrow(MailDeliveryError);
    expect(calls).toHaveLength(0);
  });

  it('rejects a whitespace-only API key as UNCONFIGURED', () => {
    expect(
      () => new ResendMailSender({ ...VALID_CONFIG, apiKey: '   ' }),
    ).toThrow(MailDeliveryError);
  });

  it('rejects a missing sender address as UNCONFIGURED', () => {
    expect(
      () => new ResendMailSender({ ...VALID_CONFIG, from: '' }),
    ).toThrow(MailDeliveryError);
  });

  it('rejects a malformed sender address as UNCONFIGURED', () => {
    expect(
      () => new ResendMailSender({ ...VALID_CONFIG, from: 'not-an-address' }),
    ).toThrow(MailDeliveryError);
  });

  it('accepts the display-name sender form documented in .env.example', async () => {
    const { calls, impl } = okFetch();
    const sender = new ResendMailSender({
      ...VALID_CONFIG,
      from: '  Credora <no-reply@credora.example>  ',
      fetchImpl: impl,
    });
    await sender.send({ kind: 'verify', to: 'pavan@credora.example', verificationUrl: VERIFY_URL });
    const body = requestBody(calls);
    expect(body.from).toBe('Credora <no-reply@credora.example>');
  });

  it('accepts a bare sender address with surrounding whitespace', () => {
    expect(
      () => new ResendMailSender({ ...VALID_CONFIG, from: '  no-reply@credora.example  ' }),
    ).not.toThrow();
  });
});
