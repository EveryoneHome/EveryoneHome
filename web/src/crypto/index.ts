// TypeScript implementation of spec/crypto.md (WebCrypto only). It must
// reproduce spec/vectors.json exactly; see crypto.test.ts.

export const SEAL_PREFIX = 'enc:v1:';
export const WRAP_PREFIX = 'wrap:v1:';
export const RECOVERY_PREFIX = 'rec:v1:';
export const RECOVERY_ITERATIONS = 310000;

export type Purpose = 'location' | 'place' | 'profile' | 'circle' | 'event' | 'device' | 'export' | 'keychain';

const subtle = globalThis.crypto.subtle;
const te = new TextEncoder();
const td = new TextDecoder();

type Bytes = Uint8Array<ArrayBuffer>;

export function b64u(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function unb64u(s: string): Bytes {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) throw new Error('bad base64url');
  const pad = s.length % 4 === 0 ? '' : '='.repeat(4 - (s.length % 4));
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function unhex(h: string): Bytes {
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function concat(...parts: Uint8Array[]): Bytes {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

export function random(n: number): Bytes {
  return globalThis.crypto.getRandomValues(new Uint8Array(n));
}

export function aad(purpose: string, circleId: string): Bytes {
  return te.encode(`everyonehome:v1:${purpose}:${circleId}`);
}

export function newCircleKey(): Bytes {
  return random(32);
}

async function aesKey(raw: Uint8Array): Promise<CryptoKey> {
  if (raw.length !== 32) throw new Error('key must be 32 bytes');
  return subtle.importKey('raw', raw as Bytes, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

export async function sealBytes(key: Uint8Array, epoch: number, purpose: Purpose, circleId: string, plaintext: Uint8Array, nonce: Bytes = random(12)): Promise<string> {
  const ct = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv: nonce, additionalData: aad(purpose, circleId) }, await aesKey(key), plaintext as Bytes));
  return `${SEAL_PREFIX}${epoch}:${b64u(concat(nonce, ct))}`;
}

export async function seal(key: Uint8Array, epoch: number, purpose: Purpose, circleId: string, value: unknown): Promise<string> {
  return sealBytes(key, epoch, purpose, circleId, te.encode(JSON.stringify(value)));
}

const SEALED = /^enc:v1:([0-9]{1,9}):([A-Za-z0-9_-]{38,})$/;

export function epochOf(sealed: string): number {
  const m = SEALED.exec(sealed);
  if (!m) throw new Error('not a sealed value');
  return Number(m[1]);
}

export async function openBytes(key: Uint8Array, purpose: Purpose, circleId: string, sealed: string): Promise<Bytes> {
  const m = SEALED.exec(sealed);
  if (!m) throw new Error('not a sealed value');
  const raw = unb64u(m[2]);
  const pt = await subtle.decrypt({ name: 'AES-GCM', iv: raw.slice(0, 12), additionalData: aad(purpose, circleId) }, await aesKey(key), raw.slice(12));
  return new Uint8Array(pt);
}

export async function open<T = unknown>(key: Uint8Array, purpose: Purpose, circleId: string, sealed: string): Promise<T> {
  return JSON.parse(td.decode(await openBytes(key, purpose, circleId, sealed))) as T;
}

/** A keyring holds every epoch's key, so older values stay readable. */
export class Keyring {
  constructor(public circleId: string, public keys: Map<number, Uint8Array> = new Map(), public epoch = 1) {}
  current(): Uint8Array {
    const k = this.keys.get(this.epoch);
    if (!k) throw new Error(`no key for epoch ${this.epoch}`);
    return k;
  }
  add(epoch: number, key: Uint8Array) {
    this.keys.set(epoch, key);
    if (epoch > this.epoch) this.epoch = epoch;
  }
  seal(purpose: Purpose, value: unknown) {
    return seal(this.current(), this.epoch, purpose, this.circleId, value);
  }
  async open<T>(purpose: Purpose, sealed: string): Promise<T> {
    const k = this.keys.get(epochOf(sealed));
    if (!k) throw new Error('missing key for epoch');
    return open<T>(k, purpose, this.circleId, sealed);
  }
}

// ---- safety code ----

/**
 * A short code two people compare side by side: the same code means their
 * devices hold the same circle key, so nobody in between swapped it. 20
 * digits (about 66 bits) from SHA-256 over the circle, the epoch and the key.
 */
export async function safetyCode(key: Uint8Array, epoch: number, circleId: string): Promise<string> {
  const h = new Uint8Array(await subtle.digest('SHA-256', concat(te.encode(`everyonehome:v1:safety:${circleId}:${epoch}:`), key) as Bytes));
  const groups: string[] = [];
  for (let i = 0; i < 4; i++) {
    const n = (h[i * 3] << 16) | (h[i * 3 + 1] << 8) | h[i * 3 + 2];
    groups.push(String(n % 100000).padStart(5, '0'));
  }
  return groups.join(' ');
}

// ---- device keys (P-256) ----

export interface DeviceKey {
  privateKey: CryptoKey;
  publicRaw: Bytes; // 65 bytes
}

export async function newDeviceKey(extractable = true): Promise<DeviceKey> {
  const kp = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, extractable, ['deriveBits']);
  const pub = new Uint8Array(await subtle.exportKey('raw', kp.publicKey));
  return { privateKey: kp.privateKey, publicRaw: pub };
}

export async function deviceKeyFromScalar(d: Uint8Array, publicRaw: Bytes): Promise<DeviceKey> {
  const jwk: JsonWebKey = { kty: 'EC', crv: 'P-256', d: b64u(d), x: b64u(publicRaw.slice(1, 33)), y: b64u(publicRaw.slice(33, 65)), ext: true };
  const privateKey = await subtle.importKey('jwk', jwk, { name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  return { privateKey, publicRaw };
}

export async function exportDeviceKey(k: DeviceKey): Promise<JsonWebKey> {
  return subtle.exportKey('jwk', k.privateKey);
}

export async function importDeviceKey(jwk: JsonWebKey): Promise<DeviceKey> {
  const privateKey = await subtle.importKey('jwk', jwk, { name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const publicRaw = concat(new Uint8Array([4]), unb64u(jwk.x!), unb64u(jwk.y!));
  return { privateKey, publicRaw };
}

async function importPublic(raw: Bytes): Promise<CryptoKey> {
  return subtle.importKey('raw', raw, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
}

async function kek(shared: ArrayBuffer, ephPub: Uint8Array, recipPub: Uint8Array, circleId: string, epoch: number): Promise<CryptoKey> {
  const ikm = await subtle.importKey('raw', shared, 'HKDF', false, ['deriveBits']);
  const bits = await subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: concat(ephPub, recipPub), info: te.encode(`everyonehome:v1:wrap:${circleId}:${epoch}`) }, ikm, 256);
  return aesKey(new Uint8Array(bits));
}

export async function wrap(circleKey: Uint8Array, recipientPublic: string, circleId: string, epoch: number, eph?: DeviceKey, nonce: Bytes = random(12)): Promise<string> {
  const recip = unb64u(recipientPublic);
  const e = eph ?? (await newDeviceKey(false));
  const shared = await subtle.deriveBits({ name: 'ECDH', public: await importPublic(recip) }, e.privateKey, 256);
  const k = await kek(shared, e.publicRaw, recip, circleId, epoch);
  const ct = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv: nonce }, k, circleKey as Bytes));
  return WRAP_PREFIX + b64u(concat(e.publicRaw, nonce, ct));
}

export async function unwrap(device: DeviceKey, wrapped: string, circleId: string, epoch: number): Promise<Bytes> {
  if (!wrapped.startsWith(WRAP_PREFIX)) throw new Error('not a wrapped key');
  const raw = unb64u(wrapped.slice(WRAP_PREFIX.length));
  if (raw.length !== 65 + 12 + 32 + 16) throw new Error('bad wrapped key');
  const ephPub = raw.slice(0, 65);
  const shared = await subtle.deriveBits({ name: 'ECDH', public: await importPublic(ephPub) }, device.privateKey, 256);
  const k = await kek(shared, ephPub, device.publicRaw, circleId, epoch);
  return new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: raw.slice(65, 77) }, k, raw.slice(77)));
}

// ---- recovery codes ----

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

export function newRecoveryCode(): string {
  const b = random(20);
  let s = '';
  b.forEach((c, i) => {
    if (i > 0 && i % 4 === 0) s += '-';
    s += CROCKFORD[c % 32];
  });
  return s;
}

export function normalizeRecoveryCode(code: string): string {
  let s = '';
  for (const ch of code.toUpperCase()) {
    if (ch === 'O') s += '0';
    else if (ch === 'I' || ch === 'L') s += '1';
    else if (CROCKFORD.includes(ch)) s += ch;
  }
  return s;
}

async function recoveryKek(code: string, salt: Bytes): Promise<CryptoKey> {
  const base = await subtle.importKey('raw', te.encode(normalizeRecoveryCode(code)), 'PBKDF2', false, ['deriveBits']);
  const bits = await subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: RECOVERY_ITERATIONS }, base, 256);
  return aesKey(new Uint8Array(bits));
}

export async function sealRecovery(code: string, circleKey: Uint8Array, epoch: number, circleId: string, salt: Bytes = random(16), nonce: Bytes = random(12)): Promise<string> {
  const pt = new Uint8Array(36);
  new DataView(pt.buffer).setUint32(0, epoch);
  pt.set(circleKey, 4);
  const ct = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv: nonce, additionalData: aad('recovery', circleId) }, await recoveryKek(code, salt), pt));
  return RECOVERY_PREFIX + b64u(concat(salt, nonce, ct));
}

export async function openRecovery(code: string, sealed: string, circleId: string): Promise<{ key: Bytes; epoch: number }> {
  if (!sealed.startsWith(RECOVERY_PREFIX)) throw new Error('not a recovery blob');
  const raw = unb64u(sealed.slice(RECOVERY_PREFIX.length));
  const pt = new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv: raw.slice(16, 28), additionalData: aad('recovery', circleId) }, await recoveryKek(code, raw.slice(0, 16)), raw.slice(28)));
  return { epoch: new DataView(pt.buffer).getUint32(0), key: pt.slice(4) };
}

// ---- invite links and pairing codes ----

export interface InviteLink {
  server: string;
  token: string;
  epoch: number;
  key: Uint8Array;
  name?: string;
  circleId?: string;
}

export function inviteURL(i: InviteLink): string {
  const p = new URLSearchParams({ t: i.token, e: String(i.epoch), k: b64u(i.key) });
  if (i.circleId) p.set('c', i.circleId);
  if (i.name) p.set('n', b64u(te.encode(i.name)));
  return `${i.server.replace(/\/$/, '')}/join#${p.toString()}`;
}

export function parseInviteURL(url: string): InviteLink | null {
  try {
    const u = new URL(url);
    if (!u.pathname.endsWith('/join')) return null;
    const p = new URLSearchParams(u.hash.slice(1));
    const t = p.get('t'), e = p.get('e'), k = p.get('k');
    if (!t || !e || !k) return null;
    const key = unb64u(k);
    if (key.length !== 32) return null;
    const n = p.get('n');
    return { server: u.origin + u.pathname.replace(/\/join$/, ''), token: t, epoch: Number(e), key, name: n ? td.decode(unb64u(n)) : undefined, circleId: p.get('c') ?? undefined };
  } catch {
    return null;
  }
}

export const PAIR_PREFIX = 'everyonehome-pair:v1:';

export function pairingCode(id: string, publicKey: string): string {
  return `${PAIR_PREFIX}${id}:${publicKey}`;
}

export function parsePairingCode(code: string): { id: string; publicKey: string } | null {
  if (!code.startsWith(PAIR_PREFIX)) return null;
  const [id, publicKey] = code.slice(PAIR_PREFIX.length).split(':');
  return id && publicKey ? { id, publicKey } : null;
}
