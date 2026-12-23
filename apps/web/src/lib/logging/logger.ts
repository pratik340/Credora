/**
 * Structured logging (P5-G audit Area 3): JSON-lines to stdout, zero runtime
 * dependencies. One JSON object per line — parseable by any log collector.
 *
 * Redaction is denylist-driven and defensive: field keys matching a sensitive
 * name (case-insensitive substring) are dropped, and any string value that
 * looks like a URL has its query string scrubbed, so a token-bearing link can
 * never pass through verbatim even when the key is innocuous.
 *
 * Hard contract: logError() emits only { name, message, digest? } from an
 * error — never a stack, never a raw object — because Prisma and other
 * library errors can embed query context in their messages and properties.
 */

/** Fields safe to emit alongside an event. Sensitive keys never survive. */
export type LogFields = Record<string, unknown>;

type Level = 'debug' | 'info' | 'warn' | 'error';

const LEVEL_WEIGHT: Record<Level, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

/** Case-insensitive substring match on keys: `resetUrl` hits `url`, `sessionId` hits `session`. */
const SENSITIVE_KEY_FRAGMENTS = [
  'password',
  'token',
  'url',
  'cookie',
  'session',
  'sessionid',
  'pan',
  'aadhaar',
  'accountnumber',
  'cardnumber',
] as const;

function isSensitiveKey(key: string): boolean {
  const lower = key.toLowerCase();
  return SENSITIVE_KEY_FRAGMENTS.some((fragment) => lower.includes(fragment));
}

/** A string that starts like an http(s) URL — the shape a mail link has. */
function looksLikeUrl(value: string): boolean {
  return /^https?:\/\//i.test(value);
}

/**
 * Strip the query string from URL-shaped strings. Query strings are where
 * single-use tokens live (verify/reset links); the path alone is safe.
 * Non-string and non-URL values pass through untouched.
 */
function scrubUrlQuery(value: string): string {
  if (!looksLikeUrl(value)) return value;
  const queryStart = value.indexOf('?');
  if (queryStart === -1) return value;
  return value.slice(0, queryStart);
}

/**
 * Deeply redact an arbitrary fields object: sensitive keys are dropped,
 * URL-shaped strings lose their query string. Returns a new object —
 * the input is never mutated.
 */
export function redact(fields: LogFields): LogFields {
  const output: LogFields = {};
  for (const [key, value] of Object.entries(fields)) {
    if (isSensitiveKey(key)) continue;
    output[key] = redactValue(value);
  }
  return output;
}

function redactValue(value: unknown): unknown {
  if (typeof value === 'string') return scrubUrlQuery(value);
  if (Array.isArray(value)) return value.map(redactValue);
  if (value instanceof Date) return value.toISOString();
  if (value !== null && typeof value === 'object') {
    return redact(value as LogFields);
  }
  return value;
}

/**
 * The only shape logError() may emit from a caught error. Errors without a
 * digest simply omit the field — the line stays valid JSON either way.
 */
export interface SafeErrorShape {
  name: string;
  message: string;
  digest?: string;
}

/**
 * Shape an unknown caught value into the safe error surface. Never returns
 * the raw object, stack, or any property beyond name/message/digest.
 */
export function toSafeError(error: unknown): SafeErrorShape {
  if (error instanceof Error) {
    const digest = (error as { digest?: unknown }).digest;
    return {
      name: error.name,
      message: error.message,
      ...(typeof digest === 'string' && digest.length > 0 ? { digest } : {}),
    };
  }
  // A thrown non-Error (string, object, undefined) still gets a valid line.
  return { name: 'NonError', message: String(error) };
}

function currentLevel(): Level {
  const raw = process.env.LOG_LEVEL;
  if (raw === 'debug' || raw === 'info' || raw === 'warn' || raw === 'error') {
    return raw;
  }
  // Unset or invalid values fall back to info.
  return 'info';
}

function emit(level: Level, event: string, fields?: LogFields): void {
  if (LEVEL_WEIGHT[level] < LEVEL_WEIGHT[currentLevel()]) return;
  const line: LogFields = {
    ts: new Date().toISOString(),
    level,
    event,
    ...(fields ? redact(fields) : {}),
  };
  process.stdout.write(`${JSON.stringify(line)}\n`);
}

/** Structured event line: `logEvent('dpdp_data_deletion_completed', counts)`. */
export function logEvent(event: string, fields?: LogFields): void {
  emit('info', event, fields);
}

/**
 * Structured error line from a caught error. Emits ONLY
 * { name, message, digest? } — never a stack or raw error object.
 */
export function logError(event: string, error: unknown): void {
  emit('error', event, { error: toSafeError(error) });
}
