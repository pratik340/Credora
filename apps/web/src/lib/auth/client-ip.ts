/**
 * ONE client-IP resolver shared by both auth entry points — the NextAuth
 * authorize() hook (options.ts) and the server actions (actions/auth.ts).
 * Two independent header readers would drift; review fix 2 collapses them.
 *
 * Trusted-proxy contract (the deployment this code ships in): the web tier
 * always sits behind exactly ONE trusted reverse proxy — the Vercel edge in
 * production, a local reverse proxy in dev. That proxy OVERWRITES
 * x-forwarded-for with the peer chain it saw. Anything to the LEFT of the
 * final entry therefore originated client-side and is spoofable; the final
 * entry is the address the trusted proxy observed as the connecting peer.
 *
 * The resolver accordingly:
 * - takes the LAST entry of x-forwarded-for and accepts it only if it parses
 *   as an IP literal — earlier entries are attacker-controlled and ignored;
 * - falls back to x-real-ip (set by the same trusted proxy) only when the
 *   forwarded chain is absent entirely;
 * - degrades to the shared 'unknown' key when neither is a valid IP. All
 *   'unknown' callers share ONE rate-limit bucket — limits tighten, never
 *   loosen, so an unresolvable IP fails safe instead of bypassing the cap.
 *
 * Known limitation, accepted for this deployment shape: with MORE than one
 * proxy hop, the last entry is the innermost proxy's address, so all clients
 * behind that hop share a bucket — again stricter, never permissive.
 */

const UNKNOWN_IP = 'unknown';

function isIpLiteral(value: string): boolean {
  if (/^(\d{1,3})(\.\d{1,3}){3}$/.test(value)) {
    return value.split('.').every((octet) => Number(octet) <= 255);
  }
  // IPv6 (including v4-mapped tails): colon-separated hex groups.
  return value.includes(':') && /^([0-9a-f]{0,4}:){1,7}([0-9a-f]{1,4}|(\d{1,3})(\.\d{1,3}){3})$/i.test(value);
}

export function resolveClientIp(headers: Headers): string {
  const forwarded = headers.get('x-forwarded-for');
  if (forwarded !== null) {
    const entries = forwarded.split(',').map((entry) => entry.trim()).filter((entry) => entry !== '');
    const last = entries[entries.length - 1];
    // Never fall back to earlier (client-supplied) entries: a malformed or
    // missing final hop means the chain cannot be trusted at all.
    return last !== undefined && isIpLiteral(last) ? last : UNKNOWN_IP;
  }
  const real = headers.get('x-real-ip')?.trim() ?? '';
  return real !== '' && isIpLiteral(real) ? real : UNKNOWN_IP;
}
