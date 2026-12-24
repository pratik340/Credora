import { afterEach, describe, expect, it, vi } from 'vitest';
import { logError, logEvent, redact, toSafeError } from '../logger';

/**
 * The logger's contract: one JSON object per line on stdout, level-filtered,
 * and redaction that never lets a token-bearing URL, a password-shaped key,
 * a session identifier, or a PAN reach the output.
 */

/** Capture raw stdout lines while `run` executes. */
function captureStdout(run: () => void): string[] {
  const lines: string[] = [];
  const write = vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
    lines.push(String(chunk));
    return true;
  });
  try {
    run();
  } finally {
    write.mockRestore();
  }
  return lines;
}

function parsedLines(run: () => void): Record<string, unknown>[] {
  return captureStdout(run).map((line) => JSON.parse(line) as Record<string, unknown>);
}

afterEach(() => {
  vi.unstubAllEnvs();
  delete process.env.LOG_LEVEL;
});

describe('redact()', () => {
  it('drops a token-bearing URL query string but keeps the path', () => {
    const out = redact({ link: 'https://credora.test/verify-email?token=SECRET-TOKEN&id=7' });
    expect(out.link).toBe('https://credora.test/verify-email');
    expect(JSON.stringify(out)).not.toContain('SECRET-TOKEN');
  });

  it('drops password-shaped keys (case-insensitive)', () => {
    const out = redact({ Password: 'hunter2', userPassword: 'hunter2', passwordHash: 'x' });
    expect(out).toEqual({});
  });

  it('drops session-shaped keys', () => {
    const out = redact({ sessionId: 'sess_123', SESSION: 'sess_456' });
    expect(out).toEqual({});
  });

  it('drops PAN-shaped values under a pan key, case-insensitively', () => {
    const out = redact({ pan: 'ABCDE1234F', PAN: 'ABCDE1234F' });
    expect(JSON.stringify(out)).not.toContain('ABCDE1234F');
    expect(out).toEqual({});
  });

  it('scrubs query strings nested inside objects and arrays', () => {
    const out = redact({
      nested: { callback: 'https://credora.test/cb?token=SECRET' },
      list: ['https://credora.test/reset-password?token=SECRET'],
    });
    expect(JSON.stringify(out)).not.toContain('SECRET');
    expect(out.nested).toEqual({ callback: 'https://credora.test/cb' });
    expect(out.list).toEqual(['https://credora.test/reset-password']);
  });

  it('leaves non-sensitive scalars untouched', () => {
    const out = redact({ payments: 3, label: 'verify', ok: true });
    expect(out).toEqual({ payments: 3, label: 'verify', ok: true });
  });

  it('drops email and credential-shaped keys', () => {
    const out = redact({ userEmail: 'pavan@credora.example', apiKey: 'sk-123', OTP: '123456' });
    expect(out).toEqual({});
  });

  it('redacts emails and key=value pairs inside innocuously-keyed string values', () => {
    const out = redact({ note: 'reach pavan@credora.example, password=hunter2' });
    expect(out.note).toBe('reach [redacted], password=[redacted]');
  });

  it('does not mutate its input', () => {
    const input = { link: 'https://credora.test/x?token=SECRET' };
    redact(input);
    expect(input.link).toBe('https://credora.test/x?token=SECRET');
  });

  it('serializes BigInt values without crashing', () => {
    const out = redact({ count: BigInt(42) });
    expect(out.count).toBe('42');
    expect(() => JSON.stringify(out)).not.toThrow();
  });

  it('survives circular references without crashing', () => {
    const circular: Record<string, unknown> = { label: 'ok' };
    circular.self = circular;
    const out = redact({ circular });
    expect(() => JSON.stringify(out)).not.toThrow();
    expect((out.circular as Record<string, unknown>).label).toBe('ok');
    expect((out.circular as Record<string, unknown>).self).toBe('[unloggable]');
  });

  it('redacts a property whose getter throws instead of propagating the throw', () => {
    const hostile = {
      get bad(): string {
        throw new Error('getter boom');
      },
      fine: 'kept',
    };
    const out = redact({ hostile });
    expect((out.hostile as Record<string, unknown>).bad).toBe('[unloggable]');
    expect((out.hostile as Record<string, unknown>).fine).toBe('kept');
  });

  it('replaces values beyond the maximum nesting depth', () => {
    let node: Record<string, unknown> = { leaf: 'value' };
    for (let i = 0; i < 15; i++) node = { child: node };
    const out = redact({ deep: node });
    expect(JSON.stringify(out)).toContain('[unloggable]');
  });
});

describe('toSafeError()', () => {
  it('emits only name, message, and digest from an Error', () => {
    const error = new Error('boom');
    error.stack = 'STACK-MUST-NOT-APPEAR';
    Object.assign(error, { query: 'SELECT * FROM users' });
    (error as { digest?: string }).digest = 'E123456';

    const safe = toSafeError(error);
    expect(safe).toEqual({ name: 'Error', message: 'boom', digest: 'E123456' });
    expect(JSON.stringify(safe)).not.toContain('STACK-MUST-NOT-APPEAR');
    expect(JSON.stringify(safe)).not.toContain('SELECT');
  });

  it('drops a digest that is not an opaque token — a URL or a sentence', () => {
    const urlDigest = new Error('boom');
    (urlDigest as { digest?: string }).digest = 'https://credora.test/x?token=SECRET';
    expect(toSafeError(urlDigest)).toEqual({ name: 'Error', message: 'boom' });

    const textDigest = new Error('boom');
    (textDigest as { digest?: string }).digest = 'secret digest with spaces';
    expect(toSafeError(textDigest)).toEqual({ name: 'Error', message: 'boom' });
  });

  it('reduces a Prisma-style multi-line message to its first line — no query frame, no emails, no tokens', () => {
    const error = new Error(
      [
        'Invalid `prisma.user.findUnique()` invocation',
        '',
        '  → 19   where: { email: "pavan@credora.example", resetToken: "SECRET-TOKEN" }',
      ].join('\n'),
    );
    error.stack = 'STACK-MUST-NOT-APPEAR';

    const safe = toSafeError(error);
    expect(safe.message).toBe('Invalid `prisma.user.findUnique()` invocation');
    expect(safe.message).not.toContain('\n');
    expect(JSON.stringify(safe)).not.toContain('pavan@credora.example');
    expect(JSON.stringify(safe)).not.toContain('SECRET-TOKEN');
    expect(JSON.stringify(safe)).not.toContain('STACK-MUST-NOT-APPEAR');
  });

  it('redacts sensitive key=value pairs, sessions, and emails inside single-line messages', () => {
    const safe = toSafeError(
      new Error(
        'auth failed: password=hunter2 token=SECRET session=sess_9 for pavan@credora.example',
      ),
    );
    expect(safe.message).toContain('auth failed');
    expect(safe.message).not.toContain('hunter2');
    expect(safe.message).not.toContain('SECRET');
    expect(safe.message).not.toContain('sess_9');
    expect(safe.message).not.toContain('pavan@credora.example');
  });

  it('scrubs the query string of URLs embedded mid-message', () => {
    const safe = toSafeError(
      new Error('link expired: https://credora.test/reset?token=SECRET-TOKEN&id=7'),
    );
    expect(safe.message).toBe('link expired: https://credora.test/reset');
  });

  it('caps message length to bound any residual leak surface', () => {
    const safe = toSafeError(new Error('x'.repeat(2000)));
    expect(safe.message.length).toBeLessThanOrEqual(512);
  });

  it('omits digest when absent — the line stays valid JSON', () => {
    const safe = toSafeError(new Error('plain'));
    expect(safe).toEqual({ name: 'Error', message: 'plain' });
    expect('digest' in safe).toBe(false);
  });

  it('shapes a thrown non-Error into a valid line', () => {
    expect(toSafeError('just a string')).toEqual({ name: 'NonError', message: 'just a string' });
    expect(toSafeError(undefined)).toEqual({ name: 'NonError', message: 'undefined' });
  });

  it('redacts a thrown string carrying secrets', () => {
    expect(toSafeError('connect failed: password=hunter2')).toEqual({
      name: 'NonError',
      message: 'connect failed: password=[redacted]',
    });
  });

  it('redacts secrets embedded in the error NAME, not just the message', () => {
    const error = new Error('boom');
    error.name = 'leak password=hunter2 pavan@credora.example';
    const safe = toSafeError(error);
    expect(safe.name).not.toContain('hunter2');
    expect(safe.name).not.toContain('pavan@credora.example');
    expect(safe.name).toContain('password=');
  });
});

describe('logger output', () => {
  it('writes one parseable JSON object per line with ts, level, event', () => {
    const lines = parsedLines(() => logEvent('test_event', { payments: 2 }));
    expect(lines).toHaveLength(1);
    const line = lines[0];
    if (!line) throw new Error('expected one line');
    expect(line.level).toBe('info');
    expect(line.event).toBe('test_event');
    expect(line.payments).toBe(2);
    expect(typeof line.ts).toBe('string');
    expect(new Date(String(line.ts)).toString()).not.toBe('Invalid Date');
  });

  it('passes event fields through redact()', () => {
    const lines = parsedLines(() =>
      logEvent('test_event', { link: 'https://credora.test/v?token=SECRET' }),
    );
    expect(JSON.stringify(lines)).not.toContain('SECRET');
    // A sensitive key (verificationUrl) would be dropped entirely; a plain
    // key keeps its value with the query string scrubbed.
    expect(lines[0]?.link).toBe('https://credora.test/v');
  });

  it('logError emits only the safe error shape', () => {
    const error = new Error('snapshot failed');
    error.stack = 'STACK-MUST-NOT-APPEAR';
    const lines = parsedLines(() => logError('test_error', error));
    const line = lines[0];
    if (!line) throw new Error('expected one line');
    expect(line.level).toBe('error');
    expect(line.event).toBe('test_error');
    expect(line.error).toEqual({ name: 'Error', message: 'snapshot failed' });
    expect(JSON.stringify(line)).not.toContain('STACK-MUST-NOT-APPEAR');
  });

  it('logError never emits raw messages, stacks, digest URLs, or PII in the JSON line', () => {
    const error = new Error('delete failed: password=hunter2 mail pavan@credora.example');
    error.stack = 'STACK-MUST-NOT-APPEAR';
    (error as { digest?: string }).digest = 'https://credora.test/x?token=SECRET';

    const lines = parsedLines(() => logError('test_error', error));
    const text = JSON.stringify(lines);
    expect(text).not.toContain('hunter2');
    expect(text).not.toContain('pavan@credora.example');
    expect(text).not.toContain('SECRET');
    expect(text).not.toContain('STACK-MUST-NOT-APPEAR');
    // The error stays observable: name and the sanitized summary survive.
    const line = lines[0] as { error?: { name?: string; message?: string } };
    expect(line.error?.name).toBe('Error');
    expect(line.error?.message).toContain('delete failed');
  });

  it('filters below the configured level', () => {
    vi.stubEnv('LOG_LEVEL', 'error');
    const lines = parsedLines(() => {
      logEvent('info_event');
      logError('error_event', new Error('kept'));
    });
    expect(lines.map((line) => line.event)).toEqual(['error_event']);
  });

  it('emits debug lines when LOG_LEVEL=debug', () => {
    vi.stubEnv('LOG_LEVEL', 'debug');
    const lines = parsedLines(() => logEvent('debug_event'));
    expect(lines.map((line) => line.event)).toEqual(['debug_event']);
  });

  it('falls back to info for unset or invalid LOG_LEVEL', () => {
    delete process.env.LOG_LEVEL;
    vi.stubEnv('LOG_LEVEL', '');
    const unset = parsedLines(() => logEvent('unset_event'));
    expect(unset).toHaveLength(1);

    vi.stubEnv('LOG_LEVEL', 'loud');
    const invalid = parsedLines(() => logEvent('invalid_event'));
    expect(invalid).toHaveLength(1);
  });
});
