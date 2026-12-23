/**
 * Tests for the fail-closed E2E database isolation validator (PR #28
 * code-review blocker fix). Every rejection path must be covered, plus the
 * two approved shapes: the CI e2e-keyboard-smoke postgres service and the
 * documented local disposable database.
 */
import { describe, expect, it } from 'vitest';
import {
  APPROVED_E2E_DB_TARGETS,
  REDACTED_URL,
  redactDatabaseUrl,
  requireApprovedE2eDatabase,
  validateE2eDatabaseUrl,
} from '../../../e2e/lib/db-isolation';

const CI_URL = 'postgresql://credora:credora@localhost:5432/credora_e2e';
const LOCAL_URL = 'postgresql://postgres:test@localhost:5432/credora_test';

describe('validateE2eDatabaseUrl', () => {
  it('fails closed when E2E_DATABASE_URL is missing', () => {
    for (const env of [{}, { E2E_DATABASE_URL: undefined }, { E2E_DATABASE_URL: '   ' }]) {
      const result = validateE2eDatabaseUrl(env);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.kind).toBe('missing');
        expect(result.error.message).toContain('E2E_DATABASE_URL is not set');
      }
    }
  });

  it('does NOT fall back to DATABASE_URL when E2E_DATABASE_URL is missing', () => {
    const result = validateE2eDatabaseUrl({
      DATABASE_URL: 'postgresql://postgres:test@localhost:5432/credora_test',
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.kind).toBe('missing');
  });

  it('accepts the CI e2e-keyboard-smoke postgres service URL', () => {
    const result = validateE2eDatabaseUrl({ E2E_DATABASE_URL: CI_URL });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.host).toBe('localhost');
      expect(result.database).toBe('credora_e2e');
    }
  });

  it('accepts the documented local disposable database URL', () => {
    const result = validateE2eDatabaseUrl({ E2E_DATABASE_URL: LOCAL_URL });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.host).toBe('localhost');
      expect(result.database).toBe('credora_test');
    }
  });

  it('accepts 127.0.0.1 loopback targets', () => {
    const result = validateE2eDatabaseUrl({
      E2E_DATABASE_URL: 'postgresql://postgres:test@127.0.0.1:5432/credora_test',
    });
    expect(result.ok).toBe(true);
  });

  it('rejects a production-like remote host even when the variable is named E2E_DATABASE_URL', () => {
    const result = validateE2eDatabaseUrl({
      E2E_DATABASE_URL: 'postgresql://user:secret@db.internal.example.com:5432/credora',
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.kind).toBe('rejected');
      expect(result.error.message).toContain('db.internal.example.com');
      expect(result.error.message).toContain('credora');
    }
  });

  it('rejects an unapproved database name on an approved host', () => {
    const result = validateE2eDatabaseUrl({
      E2E_DATABASE_URL: 'postgresql://postgres:test@localhost:5432/credora',
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.kind).toBe('rejected');
      expect(result.error.message).toContain('"credora"');
    }
  });

  it('rejects the general-purpose DATABASE_URL target shape (the shared dev database name)', () => {
    const result = validateE2eDatabaseUrl({
      E2E_DATABASE_URL: 'postgresql://postgres:postgres@localhost:5432/credora',
    });
    expect(result.ok).toBe(false);
  });

  it('rejects a non-postgres protocol', () => {
    const result = validateE2eDatabaseUrl({
      E2E_DATABASE_URL: 'mysql://root:pw@localhost:3306/credora_test',
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.kind).toBe('rejected');
  });

  it('rejects an unparseable URL without echoing the raw value', () => {
    const result = validateE2eDatabaseUrl({
      E2E_DATABASE_URL: 'postgres://poorly formed url',
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.kind).toBe('unparseable');
      expect(result.error.message).not.toContain('poorly formed url');
    }
  });

  it('rejects a URL with no host', () => {
    const result = validateE2eDatabaseUrl({ E2E_DATABASE_URL: 'postgresql:///credora_test' });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.kind).toBe('rejected');
  });

  it('never leaks userinfo (passwords) in any rejection message', () => {
    const hostile = [
      'postgresql://prod_admin:s3cret-hunter2@db.internal.example.com:5432/credora',
      'postgresql://postgres:secret-pw@localhost:5432/credora',
      'mysql://root:pw@localhost/credora_test',
      'not a url',
    ];
    for (const url of hostile) {
      const result = validateE2eDatabaseUrl({ E2E_DATABASE_URL: url });
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.message).not.toContain('s3cret-hunter2');
        expect(result.error.message).not.toContain('secret-pw');
        expect(result.error.message).not.toContain('prod_admin');
        expect(result.error.message).not.toContain('postgres:');
      }
    }
  });
});

describe('redactDatabaseUrl', () => {
  it('strips userinfo while keeping host, port, database, and query', () => {
    expect(redactDatabaseUrl('postgresql://user:pw@localhost:5432/credora_test?sslmode=disable')).toBe(
      'postgresql://localhost:5432/credora_test?sslmode=disable',
    );
  });

  it('redacts unparseable input to a fixed placeholder', () => {
    expect(redactDatabaseUrl('not a url')).toBe(REDACTED_URL);
  });
});

describe('requireApprovedE2eDatabase', () => {
  it('returns the approved target details on success', () => {
    const approved = requireApprovedE2eDatabase({ E2E_DATABASE_URL: LOCAL_URL });
    expect(approved).toEqual({ url: LOCAL_URL, host: 'localhost', database: 'credora_test' });
  });

  it('throws with a redacted message on a production-like target', () => {
    expect(() =>
      requireApprovedE2eDatabase({
        E2E_DATABASE_URL: 'postgresql://prod_admin:s3cret-hunter2@db.prod.example.com:5432/credora',
      }),
    ).toThrowError(/db\.prod\.example\.com/);
    expect(() =>
      requireApprovedE2eDatabase({
        E2E_DATABASE_URL: 'postgresql://prod_admin:s3cret-hunter2@db.prod.example.com:5432/credora',
      }),
    ).not.toThrowError(/s3cret-hunter2/);
  });

  it('throws with a redacted message when the variable is missing', () => {
    expect(() => requireApprovedE2eDatabase({})).toThrowError(/E2E database isolation check FAILED/);
  });
});

describe('approved-target inventory matches the real CI and local setup', () => {
  it('covers the CI e2e-keyboard-smoke service database and the documented local database', () => {
    const databases = APPROVED_E2E_DB_TARGETS.flatMap((t) => t.approvedDatabases).sort();
    expect(databases).toEqual(['credora_e2e', 'credora_test']);
    for (const target of APPROVED_E2E_DB_TARGETS) {
      expect(target.approvedHosts).toEqual(['localhost', '127.0.0.1']);
    }
  });
});
