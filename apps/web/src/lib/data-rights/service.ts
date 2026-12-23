import type { DataRightsDb, DeletionCounts } from './data-db';
import { verifyPassword } from '../auth/password';
import { logEvent } from '../logging/logger';

/**
 * DPDP data-rights flows: export (access right) and self-serve deletion
 * (erasure right). Plain functions of explicit dependencies — same pattern
 * as the auth service.
 *
 * CONSENT RECORD vs ZERO-RESIDUAL-DATA — explicit resolution:
 * The erasure flow records a DATA_DELETION ConsentRecord inside the SAME
 * transaction that deletes the user, and that transaction removes the
 * record along with every other row linked to the user. A persisted
 * deletion-attestation row would keep data linked to a data principal who
 * exercised erasure — the exact opposite of the zero-residual requirement
 * the audit set. DPDP erasure therefore supersedes retention of the erased
 * principal's own consent trail: the row is transient by design, exists to
 * keep the consent-state change explicit in code (PR-C can surface the
 * DATA_DELETION kind in its consent UX), and no new persistent store is
 * added. The only operational trace after a successful deletion is a
 * non-identifying console log line (row counts only — no user id, email, or
 * correlation to an account).
 */

export type DataRightsResult =
  | { ok: true; counts: DeletionCounts }
  | { ok: false; error: DataRightsError };

export type DataRightsError =
  | { code: 'NOT_FOUND' }
  | { code: 'INVALID_CREDENTIALS' };

/**
 * Delete-my-data: re-authenticate (password re-entry, the safeguard the
 * existing architecture already uses for credentials), then delete the
 * user's entire record tree in one transaction. A wrong password leaves
 * every row untouched.
 */
export async function deleteAllMyData(
  db: DataRightsDb,
  input: { userId: string; password: string },
): Promise<DataRightsResult> {
  const passwordHash = await db.getPasswordHash(input.userId);
  if (!passwordHash) return { ok: false, error: { code: 'NOT_FOUND' } };

  const valid = await verifyPassword(passwordHash, input.password);
  if (!valid) return { ok: false, error: { code: 'INVALID_CREDENTIALS' } };

  const counts = await db.deleteUserTree(input.userId, new Date());
  // Non-identifying operational event: counts only — no id, no email.
  logEvent('dpdp_data_deletion_completed', { ...counts });
  return { ok: true, counts };
}
