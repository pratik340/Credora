import type { ProfileBasics, ProfileRow } from './types';
import type {
  NewAccount,
  NewEnquiry,
  NewPayment,
  ProfileStore,
} from './profile-db';

/**
 * Profile service — the business rules for P2 entry flows.
 *
 * Every function re-derives authorization from the authenticated userId
 * (never from a client-supplied ID alone): a profile or account belongs to
 * the caller or the operation fails without mutating anything.
 */

export type ServiceErrorCode =
  | 'NOT_FOUND'
  | 'FORBIDDEN'
  | 'ALREADY_EXISTS';

export type ServiceResult<T> = { ok: true; value: T } | { ok: false; code: ServiceErrorCode };

function rederiveOwnership(
  profile: ProfileRow | null,
  userId: string,
): ServiceResult<ProfileRow> {
  if (!profile) return { ok: false, code: 'NOT_FOUND' };
  if (profile.userId !== userId) return { ok: false, code: 'FORBIDDEN' };
  return { ok: true, value: profile };
}

/**
 * Save profile basics.
 *
 * USER_ENTERED profile → updated in place.
 * DEMO profile → the locked demo-edit fork: a NEW USER_ENTERED current profile
 * carries the edits; the DEMO original keeps its content unchanged. The caller
 * (server action) redirects to the dashboard so the fork renders immediately.
 */
export async function saveProfileBasics(
  store: ProfileStore,
  userId: string,
  profileId: string,
  basics: ProfileBasics,
): Promise<ServiceResult<{ forked: boolean }>> {
  const ownership = rederiveOwnership(await store.findProfile(profileId), userId);
  if (!ownership.ok) return ownership;

  if (ownership.value.source === 'DEMO') {
    await store.forkProfileTree(profileId, basics);
    return { ok: true, value: { forked: true } };
  }
  await store.updateProfileBasics(profileId, basics);
  return { ok: true, value: { forked: false } };
}

/** Create the user's first (or a replacement) profile as USER_ENTERED. */
export async function createUserProfile(
  store: ProfileStore,
  userId: string,
  basics: ProfileBasics,
): Promise<ServiceResult<{ profileId: string }>> {
  return { ok: true, value: { profileId: await store.createProfile(userId, basics) } };
}

export async function addAccountToProfile(
  store: ProfileStore,
  userId: string,
  data: NewAccount,
): Promise<ServiceResult<{ profileId: string; forked: boolean }>> {
  const current = await store.findCurrentProfile(userId);
  if (!current) return { ok: false, code: 'NOT_FOUND' };
  if (current.userId !== userId) return { ok: false, code: 'FORBIDDEN' };

  // Demo firewall: entry on a DEMO profile forks to a USER_ENTERED copy
  // (fork + write in one transaction) instead of mutating the sample.
  if (current.source === 'DEMO') {
    return { ok: true, value: { profileId: await store.forkAndAddAccount(current.id, data), forked: true } };
  }
  await store.addAccount(current.id, data);
  return { ok: true, value: { profileId: current.id, forked: false } };
}

export async function addPaymentToAccount(
  store: ProfileStore,
  userId: string,
  accountId: string,
  data: NewPayment,
): Promise<ServiceResult<{ accountId: string; profileId: string; forked: boolean }>> {
  const owner = await store.findAccountOwner(accountId);
  if (!owner) return { ok: false, code: 'NOT_FOUND' };
  if (owner.userId !== userId) return { ok: false, code: 'FORBIDDEN' };
  const owning = await store.findProfile(owner.profileId);
  if (!owning) return { ok: false, code: 'NOT_FOUND' };

  if (owning.source === 'DEMO') {
    // Fork + write atomically: the payment lands on the fork's copy of the
    // account; the DEMO original keeps its tree untouched.
    const forkId = await store.forkAndAddPayment(accountId, data);
    return { ok: true, value: { accountId, profileId: forkId, forked: true } };
  }
  await store.addPayment(accountId, data);
  return { ok: true, value: { accountId, profileId: owning.id, forked: false } };
}

export async function addEnquiryToProfile(
  store: ProfileStore,
  userId: string,
  data: NewEnquiry,
): Promise<ServiceResult<{ profileId: string; forked: boolean }>> {
  const current = await store.findCurrentProfile(userId);
  if (!current) return { ok: false, code: 'NOT_FOUND' };
  if (current.userId !== userId) return { ok: false, code: 'FORBIDDEN' };

  if (current.source === 'DEMO') {
    return { ok: true, value: { profileId: await store.forkAndAddEnquiry(current.id, data), forked: true } };
  }
  await store.addEnquiry(current.id, data);
  return { ok: true, value: { profileId: current.id, forked: false } };
}
