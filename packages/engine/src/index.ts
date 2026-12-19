/**
 * Credora analysis engine — pure TypeScript.
 *
 * Architectural rule (blueprint): this package imports NOTHING from apps/web,
 * no database client, and no framework code. It takes plain typed inputs and
 * returns plain typed outputs with a rule trace. Lint enforces this boundary.
 *
 * Phase 0 ships the engine's first module — the money serialization contract
 * (blueprint §7) — as the seed for the P1 analysis modules.
 */

/** All money inside Credora is BigInt paise (₹1 = 100 paise). Never a float. */
export type Paise = bigint;

/**
 * Serialize BigInt paise to a base-10 string for JSON boundaries.
 * The single sanctioned serializer — raw BigInt must never reach
 * JSON.stringify, and money must never travel as a JSON number.
 */
export function serializePaise(amount: Paise): string {
  return amount.toString(10);
}

/** Parse a base-10 string back to BigInt paise. Throws on anything else. */
export function parsePaise(raw: string): Paise {
  if (!/^-?\d+$/.test(raw)) {
    throw new Error(`Invalid serialized paise amount: ${JSON.stringify(raw)}`);
  }
  return BigInt(raw);
}

/** Rupees → paise (exact, integer math). */
export function rupeesToPaise(rupees: bigint, paisePart = 0n): Paise {
  return rupees * 100n + paisePart;
}
