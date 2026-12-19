'use server';

import { defaultAuthCtx } from '@/lib/auth/context';
import { registerUser, requestPasswordReset, resetPassword, verifyEmail } from '@/lib/auth/service';
import { resolveClientIp } from '@/lib/auth/client-ip';
import { rawTokenSchema } from '@/schemas/auth';
import { headers } from 'next/headers';

/**
 * Server actions for the application-owned auth flows. Thin shells: they
 * resolve request context (client IP) and delegate to the service layer.
 */

type ActionResult =
  | { ok: true; message: string }
  | { ok: false; error: string; retryAfterMs?: number };

async function clientIp(): Promise<string> {
  // Shared trusted-client-IP resolver (review fix 2) — same code path as the
  // NextAuth authorize() hook, one documented proxy contract (client-ip.ts).
  return resolveClientIp(await headers());
}

function errorText(code: string): string {
  switch (code) {
    case 'RATE_LIMITED':
      return 'Too many attempts. Please try again in a little while.';
    case 'INVALID_INPUT':
      return 'Please check the form and try again.';
    case 'INVALID_TOKEN':
      return 'This link is invalid, expired, or already used. Request a fresh one.';
    case 'UNVERIFIED_EMAIL':
      return 'Please verify your email first — check your inbox for the verification link.';
    case 'INVALID_CREDENTIALS':
      return 'Incorrect email or password.';
    default:
      return 'Something went wrong. Please try again.';
  }
}

export async function registerAction(input: {
  email: string;
  password: string;
}): Promise<ActionResult> {
  const result = await registerUser(
    { email: input.email, password: input.password, ip: await clientIp() },
    defaultAuthCtx(),
  );
  if (!result.ok) {
    return { ok: false, error: errorText(result.error.code) };
  }
  return { ok: true, message: 'Check your inbox for a verification link.' };
}

export async function verifyEmailAction(token: string): Promise<ActionResult> {
  const parsed = rawTokenSchema.safeParse(token);
  if (!parsed.success) return { ok: false, error: errorText('INVALID_TOKEN') };
  const result = await verifyEmail(parsed.data, defaultAuthCtx());
  if (!result.ok) return { ok: false, error: errorText(result.error.code) };
  return { ok: true, message: 'Email verified. You can sign in now.' };
}

export async function requestPasswordResetAction(input: { email: string }): Promise<ActionResult> {
  const result = await requestPasswordReset(
    { email: input.email, ip: await clientIp() },
    defaultAuthCtx(),
  );
  if (!result.ok) {
    return { ok: false, error: errorText(result.error.code) };
  }
  return { ok: true, message: 'If that email is registered, a reset link is on its way.' };
}

export async function resetPasswordAction(input: {
  token: string;
  newPassword: string;
}): Promise<ActionResult> {
  const parsed = rawTokenSchema.safeParse(input.token);
  if (!parsed.success) return { ok: false, error: errorText('INVALID_TOKEN') };
  const result = await resetPassword(
    { token: parsed.data, newPassword: input.newPassword, ip: await clientIp() },
    defaultAuthCtx(),
  );
  if (!result.ok) {
    return { ok: false, error: errorText(result.error.code) };
  }
  return { ok: true, message: 'Password updated. Sign in with your new password.' };
}
