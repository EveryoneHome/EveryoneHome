import { describe, expect, it } from 'vitest';
import { b64u, newCircleKey, newRecoveryCode, wrap } from '../crypto';
import { chainLink } from './keychain';
import { makeRecoveryKey, openRecovered, openRecoveryKeys } from './recovery';

describe('recovery key', () => {
  it('opens every epoch with the code, and nothing without it', async () => {
    const code = newRecoveryCode();
    const k1 = newCircleKey();
    const up = await makeRecoveryKey(code, k1, 1, 'c_test');
    // A later rotation wraps the new key for the recovery key too, and the
    // old key vouches for it.
    const k2 = newCircleKey();
    const envelopes = { 1: up.wrapped, 2: await wrap(k2, up.public_key, 'c_test', 2) };
    const m = { recovery: up.recovery, public_key: up.public_key, anchor: up.anchor, envelopes, chain: { 2: await chainLink(k1, 1, k2, 'c_test') } };
    const keys = await openRecoveryKeys(code.toLowerCase().replace(/-/g, ' '), m, 'c_test');
    expect(keys[1]).toEqual(k1);
    expect(keys[2]).toEqual(k2);
    await expect(openRecoveryKeys(newRecoveryCode(), m, 'c_test')).rejects.toThrow();
    await expect(openRecoveryKeys(code, m, 'c_other')).rejects.toThrow();
  });

  it('ignores a key the server made up', async () => {
    const code = newRecoveryCode();
    const k1 = newCircleKey();
    const up = await makeRecoveryKey(code, k1, 1, 'c_test');
    const fake = newCircleKey();
    // Anyone can wrap for the public recovery key; only k1 can vouch.
    const envelopes = { 1: up.wrapped, 2: await wrap(fake, up.public_key, 'c_test', 2) };
    const m = { recovery: up.recovery, public_key: up.public_key, anchor: up.anchor, envelopes, chain: { 2: await chainLink(fake, 1, fake, 'c_test') } };
    const keys = await openRecoveryKeys(code, m, 'c_test');
    expect(keys[1]).toEqual(k1);
    expect(keys[2]).toBeUndefined();
  });

  it('opens the server challenge, the proof a recovery link needs', async () => {
    const code = newRecoveryCode();
    const k1 = newCircleKey();
    const up = await makeRecoveryKey(code, k1, 1, 'c_test');
    const nonce = newCircleKey();
    const m = { recovery: up.recovery, public_key: up.public_key, anchor: up.anchor, envelopes: { 1: up.wrapped }, challenge: await wrap(nonce, up.public_key, 'c_test', 0) };
    const { keys, proof } = await openRecovered(code, m, 'c_test');
    expect(keys[1]).toEqual(k1);
    expect(proof).toBe(b64u(nonce));
  });
});
