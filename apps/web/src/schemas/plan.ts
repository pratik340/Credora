import { z } from 'zod';

/**
 * Zod validation for the P3b plan trust boundaries. Plan actions carry no
 * money — item ids and the terminal resolution only — so the schemas are
 * small and strict: unknown keys (e.g. a smuggled payDownPaise field) are
 * rejected outright, matching the profile boundary's posture.
 */

/** A cuid-shaped plan or item id as the client carries it. */
const cuidSchema = z.string().min(1).max(64);

export const itemResolutionInputSchema = z
  .object({
    itemId: cuidSchema,
    resolution: z.enum(['DONE', 'SKIPPED']),
  })
  .strict();

export const dismissPlanInputSchema = z.object({ planId: cuidSchema }).strict();

export const generatePlanInputSchema = z.object({}).strict();
