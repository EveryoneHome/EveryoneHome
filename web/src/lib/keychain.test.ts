import { describe, expect, it } from 'vitest';
import { newCircleKey } from '../crypto';
import { acceptKeys, chainLink } from './keychain';

describe('key chain', () => {
  it('takes new keys only when the previous key vouches for them', async () => {
    const [k1, k2, k3, fake] = [newCircleKey(), newCircleKey(), newCircleKey(), newCircleKey()];
    const chain = { 2: await chainLink(k1, 1, k2, 'c'), 3: await chainLink(k2, 2, k3, 'c') };
    // Two rotations while the phone was off: both follow from k1.
    expect(await acceptKeys({ 1: k1 }, { 2: k2, 3: k3 }, chain, 'c')).toEqual({ 1: k1, 2: k2, 3: k3 });
    // A key the server wrapped itself is dropped, and so is what follows it.
    expect(await acceptKeys({ 1: k1 }, { 2: fake, 3: k3 }, chain, 'c')).toEqual({ 1: k1 });
    // No chain, no new key.
    expect(await acceptKeys({ 1: k1 }, { 2: k2 }, undefined, 'c')).toEqual({ 1: k1 });
    // Keys from before this device joined count when their link opens to the key we trust.
    expect(await acceptKeys({ 3: k3 }, { 1: k1, 2: k2 }, chain, 'c')).toEqual({ 1: k1, 2: k2, 3: k3 });
    // A made-up old key is dropped: otherwise the server could write "old" content of its own.
    expect(await acceptKeys({ 2: k2 }, { 1: fake }, chain, 'c')).toEqual({ 2: k2 });
    expect(await acceptKeys({ 2: k2 }, { 1: k1 }, {}, 'c')).toEqual({ 2: k2 });
    // The link must be for this circle.
    expect(await acceptKeys({ 1: k1 }, { 2: k2 }, { 2: await chainLink(k1, 1, k2, 'other') }, 'c')).toEqual({ 1: k1 });
  });
});
