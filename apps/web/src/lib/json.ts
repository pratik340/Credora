import { Prisma } from '@prisma/client';
import type { TraceEntry } from '@credora/engine';

/**
 * Explicit engine→JSON mappings for the P4 Json columns. Prisma's
 * InputJsonValue rejects types without index signatures (readonly engine
 * interfaces, readonly arrays), so these build plain JSON values field by
 * field — no casts, and undefined keys are omitted rather than nulled so a
 * stored payload round-trips byte-for-byte.
 */

export function traceEntryToJson(entry: TraceEntry): Prisma.InputJsonValue {
  return {
    rule: entry.rule,
    message: entry.message,
    ...(entry.inputs === undefined ? {} : { inputs: { ...entry.inputs } }),
    ...(entry.formula === undefined ? {} : { formula: entry.formula }),
    ...(entry.output === undefined ? {} : { output: entry.output }),
  };
}

export function traceEntriesToJson(trace: readonly TraceEntry[]): Prisma.InputJsonValue[] {
  return trace.map(traceEntryToJson);
}
