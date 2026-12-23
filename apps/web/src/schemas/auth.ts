import { z } from 'zod';

/** Validation at every trust boundary (blueprint security posture). */

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .email({ message: 'Enter a valid email address' })
  .max(254);

export const passwordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .max(128)
  .regex(/[a-zA-Z]/, 'Password must contain a letter')
  .regex(/[0-9]/, 'Password must contain a number');

/** The registration consent gate: acceptance must be explicit (P5). */
export const consentAcceptedSchema = z
  .boolean()
  .refine((accepted) => accepted, { message: 'Accept the Terms and privacy notice to register' });

export const registerSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
  acceptedTerms: consentAcceptedSchema,
});

export const rawTokenSchema = z
  .string()
  .min(20)
  .max(100)
  .regex(/^[A-Za-z0-9_-]+$/, 'Malformed token');

export type RegisterInput = z.infer<typeof registerSchema>;
