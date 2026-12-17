import { describe, expect, it } from 'vitest';
import { newCircleKey, newRecoveryCode, wrap } from '../crypto';
import { makeRecoveryKey, openRecoveryKeys } from './recovery';

describe('recovery key', () => {
  it('opens every epoch with the code, and nothing without it', async () => {
    const code = newRecoveryCode();
    const k1 = newCircleKey();
    const up = await makeRecoveryKey(code, k1, 1, 'c_test');
    // A later rotation wraps the new key for the recovery key too.
    const k2 = newCircleKey();
    const envelopes = { 1: up.wrapped, 2: await wrap(k2, up.public_key, 'c_test', 2) };
    const keys = await openRecoveryKeys(code.toLowerCase().replace(/-/g, ' '), { recovery: up.recovery, public_key: up.public_key, envelopes }, 'c_test');
    expect(keys[1]).toEqual(k1);
    expect(keys[2]).toEqual(k2);
    await expect(openRecoveryKeys(newRecoveryCode(), { recovery: up.recovery, public_key: up.public_key, envelopes }, 'c_test')).rejects.toThrow();
    await expect(openRecoveryKeys(code, { recovery: up.recovery, public_key: up.public_key, envelopes }, 'c_other')).rejects.toThrow();
  });
});
