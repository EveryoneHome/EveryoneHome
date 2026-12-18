// Thin client for /api/v1. Everything personal is sealed before it gets here.

export class ApiError extends Error {
  constructor(public status: number, public code: string) {
    super(`${status} ${code}`);
  }
}

/** Why a request failed, in a word: rate limited, offline, or something else. */
export function failureKind(e: unknown): 'busy' | 'offline' | 'other' {
  if (e instanceof ApiError) return e.status === 429 || e.status === 503 ? 'busy' : 'other';
  if (e instanceof TypeError || (typeof navigator !== 'undefined' && navigator.onLine === false)) return 'offline';
  return 'other';
}

export interface Credentials {
  circle_id: string;
  member_id: string;
  device_id: string;
  token: string;
  epoch: number;
  role: 'admin' | 'member' | 'viewer';
}

export interface WireMember {
  id: string;
  circle_id: string;
  role: 'admin' | 'member' | 'viewer';
  profile_enc: string;
  paused_until: number;
  created_at: number;
}
export interface WireDevice {
  id: string;
  member_id: string;
  platform: string;
  name_enc?: string;
  public_key: string;
  created_at: number;
  last_seen: number;
}
export interface WireLocation {
  member_id: string;
  data: string;
  updated_at: number;
}
export interface WirePlace {
  id: string;
  data: string;
  updated_at: number;
}
export interface WireEvent {
  id: number;
  member_id: string;
  kind: 'alert' | 'sos' | 'seen' | 'ping';
  data: string;
  created_at: number;
}
export interface WireCircle {
  id: string;
  name_enc: string;
  epoch: number;
  rotation_needed: boolean;
  history_days: number;
  telegram_kinds: string[];
  created_at: number;
}
export interface Snapshot {
  circle: WireCircle;
  members: WireMember[];
  devices: WireDevice[];
  locations: WireLocation[];
  places: WirePlace[];
  me: string;
  device: string;
  pending_invites: number;
  telegram: boolean;
  recovery_key?: string;
}

export class Api {
  constructor(public base: string, public token = '') {}

  async req<T>(method: string, path: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (this.token) headers.Authorization = `Bearer ${this.token}`;
    const res = await fetch(`${this.base}/api/v1${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    if (!res.ok && res.status !== 202) {
      let code = 'error';
      try {
        code = (await res.json()).error;
      } catch {
        /* empty */
      }
      throw new ApiError(res.status, code);
    }
    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  }

  info() {
    return this.req<{ setup_open: boolean; version: string; tiles_url?: string; pmtiles: boolean; public_url?: string; demo_hours?: number; geocoder?: string }>('GET', '/info');
  }
  setup(body: unknown) {
    return this.req<Credentials>('POST', '/setup', body);
  }
  join(body: unknown) {
    return this.req<Credentials>('POST', '/join', body);
  }
  snapshot() {
    return this.req<Snapshot>('GET', '/circle');
  }
  keys() {
    return this.req<{ epoch: number; rotation_needed: boolean; envelopes: Record<string, string>; chain?: Record<string, string> }>('GET', '/me/keys');
  }
  putLocation(data: string) {
    return this.req<WireLocation>('PUT', '/me/location', { data });
  }
  putProfile(profile_enc: string) {
    return this.req<WireMember>('PUT', '/me/profile', { profile_enc });
  }
  setPause(paused_until: number) {
    return this.req<WireMember>('PUT', '/me/sharing', { paused_until });
  }
  addEvent(kind: WireEvent['kind'], data: string) {
    return this.req<WireEvent>('POST', '/events', { kind, data });
  }
  events(after = 0) {
    return this.req<WireEvent[]>('GET', `/events?after=${after}`);
  }
  addPlace(data: string) {
    return this.req<WirePlace>('POST', '/places', { data });
  }
  putPlace(id: string, data: string) {
    return this.req<WirePlace>('PUT', `/places/${encodeURIComponent(id)}`, { data });
  }
  deletePlace(id: string) {
    return this.req<void>('DELETE', `/places/${encodeURIComponent(id)}`);
  }
  invite(role: string) {
    return this.req<{ token: string; role: string; expires_at: number }>('POST', '/invites', { role });
  }
  patchCircle(body: { name_enc?: string; history_days?: number; telegram_kinds?: string[] }) {
    return this.req<WireCircle>('PATCH', '/circle', body);
  }
  deleteCircle() {
    return this.req<void>('DELETE', '/circle');
  }
  setRole(id: string, role: string) {
    return this.req<WireMember>('PATCH', `/members/${encodeURIComponent(id)}`, { role });
  }
  removeMember(id: string) {
    return this.req<void>('DELETE', `/members/${encodeURIComponent(id)}`);
  }
  leave() {
    return this.req<void>('DELETE', '/me');
  }
  removeDevice(id: string) {
    return this.req<void>('DELETE', `/devices/${encodeURIComponent(id)}`);
  }
  rotate(body: unknown) {
    return this.req<{ epoch: number }>('POST', '/circle/rotate', body);
  }
  getRecovery() {
    return this.req<{ recovery: string; public_key?: string; envelopes?: Record<string, string> }>('GET', '/circle/recovery');
  }
  putRecovery(body: { recovery: string; public_key?: string; epoch?: number; wrapped?: string; anchor?: string }) {
    return this.req<void>('PUT', '/circle/recovery', body);
  }
  recover(token: string) {
    return this.req<{ circle_id: string; recovery: string; public_key: string; anchor: string; envelopes: Record<string, string>; chain?: Record<string, string>; challenge?: string }>('POST', '/recover', { token });
  }
  history(memberId: string, since: number) {
    return this.req<WireLocation[]>('GET', `/members/${encodeURIComponent(memberId)}/history?since=${since}`);
  }
  createPairing(public_key: string, platform: string) {
    return this.req<{ id: string; secret: string; expires_at: number }>('POST', '/pairings', { public_key, platform });
  }
  collectPairing(id: string, secret: string) {
    return this.req<(Credentials & { wrapped: string }) | { status: 'waiting' }>('GET', `/pairings/${encodeURIComponent(id)}?secret=${encodeURIComponent(secret)}`);
  }
  pairingKey(id: string) {
    return this.req<{ public_key: string; platform: string }>('GET', `/pairings/${encodeURIComponent(id)}/key`);
  }
  approvePairing(id: string, body: { public_key: string; epoch: number; wrapped: string }) {
    return this.req<void>('POST', `/pairings/${encodeURIComponent(id)}/approve`, body);
  }
  server() {
    return this.req<ServerHealth>('GET', '/server');
  }

  telegram() {
    return this.req<{ configured: boolean; linked: boolean; bot_username?: string; link?: string }>('GET', '/telegram');
  }
  setTelegram(bot_token: string, lang: string) {
    return this.req<{ configured: boolean; linked: boolean; bot_username?: string; link?: string }>('PUT', '/telegram', { bot_token, lang });
  }
  unlinkTelegram() {
    return this.req<void>('DELETE', '/telegram');
  }
  testTelegram() {
    return this.req<void>('POST', '/telegram/test');
  }

  /** Server-Sent Events over fetch, so the token goes in a header. */
  stream(onMessage: (m: { type: string; data: unknown }) => void, signal: AbortSignal): Promise<void> {
    return (async () => {
      const res = await fetch(`${this.base}/api/v1/stream`, { headers: { Authorization: `Bearer ${this.token}` }, signal });
      if (!res.ok || !res.body) throw new ApiError(res.status, 'stream');
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buf = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) return;
        buf += value;
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const chunk = buf.slice(0, i);
          buf = buf.slice(i + 2);
          const data = chunk
            .split('\n')
            .filter((l) => l.startsWith('data: '))
            .map((l) => l.slice(6))
            .join('\n');
          const ev = /^event: (.*)$/m.exec(chunk)?.[1];
          if (data && !ev) {
            try {
              onMessage(JSON.parse(data));
            } catch {
              /* ignore */
            }
          }
        }
      }
    })();
  }
}

/** What a circle's admin sees about the server itself; nothing about people. */
export interface ServerHealth {
  version: string;
  latest?: string;
  update: boolean;
  uptime: number;
  db_bytes: number;
  disk_free?: number;
  backups: number;
  last_backup?: number;
  map_local: boolean;
  fonts_local: boolean;
}
