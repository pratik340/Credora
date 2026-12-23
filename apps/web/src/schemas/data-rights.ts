import { z } from 'zod';

/** Validation at the data-rights trust boundaries. */

/**
 * Delete-my-data confirmation: the user must re-enter their password
 * (re-authentication safeguard for a destructive, irreversible operation).
 */
export const deleteDataSchema = z.object({
  password: z.string().min(1, 'Enter your password to confirm').max(128),
});

export type DeleteDataInput = z.infer<typeof deleteDataSchema>;
