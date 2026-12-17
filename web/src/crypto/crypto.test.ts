import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as c from './index';

const vectors = JSON.parse(readFileSync(fileURLToPath(new URL('../../../spec/vectors.json', import.meta.url)), 'utf8'));

describe('spec/vectors.json', () => {
  it('seals exactly like the reference', async () => {
    for (const v of vectors.seal) {
      const got = await c.sealBytes(c.unhex(v.key_hex), v.epoch, v.purpose, v.circle_id, new TextEncoder().encode(v.plaintext), c.unhex(v.nonce_hex));
      expect(got, v.name).toBe(v.sealed);
      const pt = await c.openBytes(c.unhex(v.key_hex), v.purpose, v.circle_id, v.sealed);
      expect(new TextDecoder().decode(pt)).toBe(v.plaintext);
      expect(c.epochOf(v.sealed)).toBe(v.epoch);
    }
  });
  it('rejects tampered or misbound values', async () => {
    for (const v of vectors.reject) {
      await expect(c.openBytes(c.unhex(v.key_hex), v.purpose, v.circle_id, v.sealed), v.name).rejects.toThrow();
    }
  });
  it('wraps exactly like the reference', async () => {
    for (const v of vectors.wrap) {
      const eph = await c.deviceKeyFromScalar(c.unhex(v.ephemeral_private_hex), c.unb64u(v.ephemeral_public));
      const got = await c.wrap(c.unhex(v.circle_key_hex), v.recipient_public, v.circle_id, v.epoch, eph, c.unhex(v.nonce_hex));
      expect(got, v.name).toBe(v.wrapped);
      const recip = await c.deviceKeyFromScalar(c.unhex(v.recipient_private_hex), c.unb64u(v.recipient_public));
      expect(c.hex(await c.unwrap(recip, v.wrapped, v.circle_id, v.epoch))).toBe(v.circle_key_hex);
      await expect(c.unwrap(recip, v.wrapped, v.circle_id, v.epoch + 1)).rejects.toThrow();
    }
  });
  it('recovers exactly like the reference', async () => {
    for (const v of vectors.recovery) {
      expect(c.normalizeRecoveryCode(v.code)).toBe(v.normalized);
      const got = await c.sealRecovery(v.code, c.unhex(v.circle_key_hex), v.epoch, v.circle_id, c.unhex(v.salt_hex), c.unhex(v.nonce_hex));
      expect(got).toBe(v.sealed);
      const r = await c.openRecovery('abcd efgh jkmn pqrs tvw0', v.sealed, v.circle_id);
      expect(r.epoch).toBe(v.epoch);
      expect(c.hex(r.key)).toBe(v.circle_key_hex);
    }
  }, 20000);
});

describe('round trips', () => {
  it('keyring, device keys, invites, pairing codes', async () => {
    const kr = new c.Keyring('c_x');
    kr.add(1, c.newCircleKey());
    const s = await kr.seal('location', { lat: 1, lon: 2 });
    expect(await kr.open('location', s)).toEqual({ lat: 1, lon: 2 });
    kr.add(2, c.newCircleKey());
    expect(await kr.open('location', s)).toEqual({ lat: 1, lon: 2 });
    expect(c.epochOf(await kr.seal('place', {}))).toBe(2);

    const dk = await c.newDeviceKey();
    const back = await c.importDeviceKey(await c.exportDeviceKey(dk));
    const w = await c.wrap(kr.current(), c.b64u(dk.publicRaw), 'c_x', 2);
    expect(c.hex(await c.unwrap(back, w, 'c_x', 2))).toBe(c.hex(kr.current()));

    const url = c.inviteURL({ server: 'https://home.example/eh/', token: 'tok', epoch: 2, key: kr.current(), name: 'Rossi 🏡' });
    const p = c.parseInviteURL(url)!;
    expect(p.server).toBe('https://home.example/eh');
    expect(p.name).toBe('Rossi 🏡');
    expect(c.hex(p.key)).toBe(c.hex(kr.current()));
    expect(c.parseInviteURL('https://x/join#t=a')).toBeNull();
    expect(c.parsePairingCode(c.pairingCode('p_1', 'PUB'))).toEqual({ id: 'p_1', publicKey: 'PUB' });

    const code = c.newRecoveryCode();
    expect(code).toMatch(/^([0-9A-Z]{4}-){4}[0-9A-Z]{4}$/);
  });

  it('makes the same safety code for the same key only', async () => {
    const k = c.newCircleKey();
    const a = await c.safetyCode(k, 2, 'c1');
    expect(a).toMatch(/^\d{5}( \d{5}){3}$/);
    expect(await c.safetyCode(new Uint8Array(k), 2, 'c1')).toBe(a);
    expect(await c.safetyCode(c.newCircleKey(), 2, 'c1')).not.toBe(a);
    expect(await c.safetyCode(k, 3, 'c1')).not.toBe(a);
    expect(await c.safetyCode(k, 2, 'c2')).not.toBe(a);
  });
});
