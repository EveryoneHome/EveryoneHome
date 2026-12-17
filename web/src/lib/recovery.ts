// The circle's recovery key. At setup (and whenever an admin makes a new
// recovery code) the browser makes a P-256 key pair just for recovery, seals
// its private half with the recovery code (rec:v1) and wraps the circle key
// for its public half (wrap:v1). Every key rotation wraps for it too, so the
// code keeps opening the newest key. The server never sees the code.
import { b64u, deviceKeyFromScalar, exportDeviceKey, newDeviceKey, openRecovery, sealRecovery, unb64u, unwrap, wrap } from '../crypto';

export interface RecoveryUpload {
  recovery: string;
  public_key: string;
  epoch: number;
  wrapped: string;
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
  };
}

export interface RecoveryMaterial {
  recovery: string;
  public_key: string;
  envelopes: Record<string, string>;
}

/** Opens every epoch's circle key with the recovery code. Throws on a wrong code. */
export async function openRecoveryKeys(code: string, m: RecoveryMaterial, circleId: string): Promise<Record<number, Uint8Array>> {
  const { key: d } = await openRecovery(code, m.recovery, circleId);
  const rk = await deviceKeyFromScalar(d, unb64u(m.public_key));
  const keys: Record<number, Uint8Array> = {};
  for (const [e, w] of Object.entries(m.envelopes)) keys[Number(e)] = await unwrap(rk, w, circleId, Number(e));
  return keys;
}
