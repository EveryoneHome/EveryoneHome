// The circle's recovery key. At setup (and whenever an admin makes a new
// recovery code) the browser makes a P-256 key pair just for recovery, seals
// its private half with the recovery code (rec:v1) and wraps the circle key
// for its public half (wrap:v1). Every key rotation wraps for it too, so the
// code keeps opening the newest key. The server never sees the code.
//
// The anchor is that epoch's circle key, sealed with the code too: the start
// of the key chain (lib/keychain.ts). Later keys count only if the chain
// vouches for them, so the server can't pass off a key of its own.
import { b64u, deviceKeyFromScalar, exportDeviceKey, newDeviceKey, openRecovery, sealRecovery, unb64u, unwrap, wrap } from '../crypto';
import { acceptKeys } from './keychain';

export interface RecoveryUpload {
  recovery: string;
  public_key: string;
  epoch: number;
  wrapped: string;
  anchor: string;
}

export async function makeRecoveryKey(code: string, circleKey: Uint8Array, epoch: number, circleId: string): Promise<RecoveryUpload> {
  const rk = await newDeviceKey(true);
  const d = unb64u((await exportDeviceKey(rk)).d!);
  const publicKey = b64u(rk.publicRaw);
  return {
    recovery: await sealRecovery(code, d, 1, circleId),
    public_key: publicKey,
    epoch,
    wrapped: await wrap(circleKey, publicKey, circleId, epoch),
    anchor: await sealRecovery(code, circleKey, epoch, circleId),
  };
}

export interface RecoveryMaterial {
  recovery: string;
  public_key: string;
  anchor: string;
  envelopes: Record<string, string>;
  chain?: Record<string, string>;
  /** A random value the server wrapped for the recovery key (epoch 0). */
  challenge?: string;
}

/** Opens every epoch's circle key with the recovery code. Throws on a wrong code. */
export async function openRecoveryKeys(code: string, m: RecoveryMaterial, circleId: string): Promise<Record<number, Uint8Array>> {
  return (await openRecovered(code, m, circleId)).keys;
}

/** Like openRecoveryKeys, and also opens the server's challenge: the
 * proof the recovery link needs to join, so the link alone is not enough. */
export async function openRecovered(code: string, m: RecoveryMaterial, circleId: string): Promise<{ keys: Record<number, Uint8Array>; proof?: string }> {
  const { key: d } = await openRecovery(code, m.recovery, circleId);
  const rk = await deviceKeyFromScalar(d, unb64u(m.public_key));
  const anchor = await openRecovery(code, m.anchor, circleId);
  const candidates: Record<number, Uint8Array> = {};
  for (const [e, w] of Object.entries(m.envelopes)) candidates[Number(e)] = await unwrap(rk, w, circleId, Number(e));
  const keys = await acceptKeys({ [anchor.epoch]: anchor.key }, candidates, m.chain, circleId);
  const proof = m.challenge ? b64u(await unwrap(rk, m.challenge, circleId, 0)) : undefined;
  return { keys, proof };
}
