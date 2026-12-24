/**
 * Structured logging (P5-G audit Area 3): JSON-lines to stdout, zero runtime
 * dependencies. One JSON object per line — parseable by any log collector.
 *
 * Redaction is denylist-driven and defensive: field keys matching a sensitive
 * name (case-insensitive substring) are dropped, and any string value that
 * looks like a URL has its query string scrubbed, so a token-bearing link can
 * never pass through verbatim even when the key is innocuous. Plain string
 * values get the same in-value scrubbing (sensitive key=value pairs, bare
 * email addresses), because error messages and free-text fields are the leak
 * path review flagged: Prisma errors, for instance, embed full query context —
 * including user data — in `error.message`.
 *
 * Hard contract: logError() emits only { name, message, digest? } from an
 * error — never a stack, never a raw object. The message is reduced to its
 * first line (library errors like Prisma attach the offending query as a
 * multi-line code frame below it), then scrubbed through the same redaction
 * as field values, then length-capped. The digest is emitted only when it is
 * an opaque token (Next.js digests are hashes); anything else — a URL, a
 * sentence, an embedded secret — is dropped.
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
  'email',
  'secret',
  'authorization',
  'apikey',
  'api_key',
  'otp',
  'cvv',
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

/** Any URL-shaped substring: query strings carry tokens even mid-sentence. */
const URL_SUBSTRING = /https?:\/\/\S+/gi;

/**
 * Sensitive key=value (or key: value) pairs embedded in free text —
 * `password=hunter2`, `token: abc`, `apiKey "sk-..."` — with the value
 * redacted and the key kept for classification.
 */
const SENSITIVE_KV_PATTERN = new RegExp(
  `(${SENSITIVE_KEY_FRAGMENTS.join('|')})\\s*[=:]\\s*("[^"]*"|'[^']*'|\\S+)`,
  'gi',
);

/** Email addresses are personal data; error text carries them routinely. */
const EMAIL_PATTERN = /(?:[A-Za-z0-9._%+-]+)@(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,}/g;

/** Messages longer than this are truncated — bounds any residual leak surface. */
const MAX_MESSAGE_LENGTH = 512;

/**
 * Scrub sensitive content out of free text: URL query strings, embedded
 * sensitive key=value pairs, and email addresses. The key or URL path stays —
 * classification survives, values do not.
 */
function redactText(text: string): string {
  return text
    .replace(URL_SUBSTRING, (match) => scrubUrlQuery(match))
    .replace(SENSITIVE_KV_PATTERN, '$1=[redacted]')
    .replace(EMAIL_PATTERN, '[redacted]');
}

/**
 * Reduce an error message to its safe log surface: first line only (library
 * errors attach query context as a multi-line code frame below the summary),
 * redacted, and length-capped.
 */


function sanitizeMessage(raw: string): string {
  const firstLine = (raw.split('\n')[0] ?? '').replace(/\s+/g, ' ').trim();
  const redacted = redactText(firstLine);
  return redacted.length > MAX_MESSAGE_LENGTH ? redacted.slice(0, MAX_MESSAGE_LENGTH) : redacted;
}

/**
 * Deeply redact an arbitrary fields object: sensitive keys are dropped,
 * string values get in-value scrubbing. Returns a new object —
 * the input is never mutated.
 *
 * Crash-safe by contract: BigInt values, circular references, depth
 * overflow, and properties whose getter throws all degrade to safe
 * placeholders instead of taking down the caller. Logging must never
 * become the crash.
 */
export function redact(fields: LogFields): LogFields {
  return redactObject(fields, new WeakSet<object>(), 0);
}

/** Beyond this nesting depth a value is replaced, not recursed into. */
const MAX_REDACT_DEPTH = 10;

function redactObject(fields: LogFields, seen: WeakSet<object>, depth: number): LogFields {
  const output: LogFields = {};
  let keys: string[];
  try {
    // Object.keys reads only enumerable own keys — it does not invoke getters,
    // so each property value is read (and can fail) in isolation below.
    keys = Object.keys(fields);
  } catch {
    return { unloggable: true };
  }
  for (const key of keys) {
    if (isSensitiveKey(key)) continue;
    let value: unknown;
    try {
      value = (fields as Record<string, unknown>)[key];
    } catch {
      // A throwing getter is redacted, not propagated.
      output[key] = '[unloggable]';
      continue;
    }
    output[key] = redactValue(value, seen, depth);
  }
  return output;
}

function redactValue(value: unknown, seen: WeakSet<object>, depth: number): unknown {
  if (typeof value === 'string') return redactText(scrubUrlQuery(value));
  // BigInt has no JSON representation and would crash JSON.stringify.
  if (typeof value === 'bigint') return value.toString();
  if (Array.isArray(value)) {
    if (seen.has(value) || depth >= MAX_REDACT_DEPTH) return '[unloggable]';
    seen.add(value);
    return value.map((item) => redactValue(item, seen, depth + 1));
  }
  if (value instanceof Date) return value.toISOString();
  if (value !== null && typeof value === 'object') {
    if (seen.has(value) || depth >= MAX_REDACT_DEPTH) return '[unloggable]';
    seen.add(value);
    return redactObject(value as LogFields, seen, depth + 1);
  }
  return value;
}

/**
 * The only shape logError() may emit from a caught error. Errors without a
 * usable digest simply omit the field — the line stays valid JSON either way.
 */
export interface SafeErrorShape {
  name: string;
  message: string;
  digest?: string;
}

/**
 * A digest is safe to emit only when it is an opaque short token — Next.js
 * digests are hashes. A URL, sentence, or secret-shaped string is dropped.
 */
const SAFE_DIGEST_PATTERN = /^[A-Za-z0-9_-]{6,64}$/;

/**
 * Shape an unknown caught value into the safe error surface. Never returns
 * the raw object, stack, or any property beyond name/message/digest.
 */
export function toSafeError(error: unknown): SafeErrorShape {
  if (error instanceof Error) {
    const digest = (error as { digest?: unknown }).digest;
    const safeDigest =
      typeof digest === 'string' && SAFE_DIGEST_PATTERN.test(digest) ? digest : undefined;
    return {
      // Error.name is attacker-influenceable in places (subclass names,
      // message-bearing names) — it gets the same redaction as the message.
      name: redactText(error.name),
      message: sanitizeMessage(error.message),
      ...(safeDigest !== undefined ? { digest: safeDigest } : {}),
    };
  }
  // A thrown non-Error (string, object, undefined) still gets a valid line,
  // scrubbed through the same redaction — a thrown string can carry secrets.
  return { name: 'NonError', message: sanitizeMessage(String(error)) };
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
  // Belt and braces: redact() is crash-safe, but emit() must never throw
  // regardless — a failed line degrades to a marker, never an exception.
  let json: string;
  try {
    json = JSON.stringify(line);
  } catch {
    json = JSON.stringify({ ts: line.ts, level, event, fields: '[unloggable]' });
  }
  process.stdout.write(`${json}\n`);
}

/** Structured event line: `logEvent('dpdp_data_deletion_completed', counts)`. */
export function logEvent(event: string, fields?: LogFields): void {
  emit('info', event, fields);
}

/**
 * Structured error line from a caught error. Emits ONLY
 * { name, message, digest? } — never a stack or raw error object. The
 * message is sanitized (first line, redacted, capped) and the digest is
 * emitted only when it is an opaque token.
 */
export function logError(event: string, error: unknown): void {
  emit('error', event, { error: toSafeError(error) });
}
