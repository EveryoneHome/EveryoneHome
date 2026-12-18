// The key chain: at every rotation the admin's device seals the new circle
// key with the previous one (purpose "keychain"). A device takes a new key
// from the server only if the key it already trusts vouches for it, so the
// server can't hand out a key of its own and read what comes next.
import { b64u, openBytes, sealBytes } from '../crypto';

/** The link that vouches for the key of epoch `from + 1`. */
export function chainLink(prev: Uint8Array, from: number, next: Uint8Array, circleId: string): Promise<string> {
  return sealBytes(prev, from, 'keychain', circleId, next);
}

/**
 * Returns the trusted keys plus the candidates the chain vouches for, epoch
 * by epoch. Newer keys must be vouched for by the key before them. Older keys
 * (from before this device joined) are checked the other way round: the link
 * sealed with the old key must open to the next key we already trust. A key
 * the server made up could otherwise "open" content the server wrote itself.
 */
export async function acceptKeys(trusted: Record<number, Uint8Array>, candidates: Record<number, Uint8Array>, chain: Record<string, string> | undefined, circleId: string): Promise<Record<number, Uint8Array>> {
  const out = { ...trusted };
  const known = Object.keys(trusted).map(Number);
  const low = known.length ? Math.min(...known) : Infinity;
  const older = Object.keys(candidates).map(Number).filter((e) => e < low).sort((a, b) => b - a);
  for (const e of older) {
    const next = out[e + 1];
    const link = chain?.[String(e + 1)];
    if (!next || !link) continue;
    try {
      const vouched = await openBytes(candidates[e], 'keychain', circleId, link);
      if (b64u(vouched) === b64u(next)) out[e] = candidates[e];
    } catch {
      /* not part of the chain: ignore */
    }
  }
  for (const e of Object.keys(candidates).map(Number).sort((a, b) => a - b)) {
    if (out[e] || e < low) continue;
    const key = candidates[e];
    const prev = out[e - 1];
    const link = chain?.[String(e)];
    if (!prev || !link) continue;
    try {
      const vouched = await openBytes(prev, 'keychain', circleId, link);
      if (b64u(vouched) === b64u(key)) out[e] = key;
    } catch {
      /* not vouched for: ignore */
    }
  }
  return out;
}
