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
 * by epoch. Epochs older than every trusted key (from before this device
 * joined) only open old data, and are taken as they are.
 */
export async function acceptKeys(trusted: Record<number, Uint8Array>, candidates: Record<number, Uint8Array>, chain: Record<string, string> | undefined, circleId: string): Promise<Record<number, Uint8Array>> {
  const out = { ...trusted };
  const known = Object.keys(trusted).map(Number);
  const low = known.length ? Math.min(...known) : Infinity;
  for (const e of Object.keys(candidates).map(Number).sort((a, b) => a - b)) {
    if (out[e]) continue;
    const key = candidates[e];
    if (e < low) {
      out[e] = key;
      continue;
    }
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
