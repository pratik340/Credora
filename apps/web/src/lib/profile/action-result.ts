/**
 * Result shape shared by every profile server action. Declared in a plain
 * module — not inside the 'use server' file — so client components can import
 * the type without pulling server-only code into their bundle.
 */
export type ProfileActionResult =
  | { ok: true; message: string; forked?: boolean }
  | { ok: false; error: string };
