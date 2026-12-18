// The circle as this device sees it: the server's snapshot, decrypted, kept
// up to date by the stream. Nothing here ever leaves the device in clear.
import { useSyncExternalStore } from 'react';
import { b64u, epochOf, newCircleKey, unb64u, unwrap, wrap, type Purpose } from '../crypto';
import { Api, ApiError, type Snapshot, type WireEvent, type WireLocation, type WireMember, type WirePlace } from './api';
import { Geofence } from './geo';
import { isNative, onNative, toNative } from './native';
import { deviceOf, keyringOf, saveSession, withKey, type Session } from './session';
import { makeRecoveryKey } from './recovery';
import { acceptKeys, chainLink } from './keychain';
import { getLang } from '../i18n';

export interface Profile {
  name: string;
  color: string;
  emoji?: string;
  simple?: boolean;
  phone?: string;
  /** Show my position on the map. New members start with arrivals only (false);
   * profiles from before this choice existed (undefined) keep the map. */
  onMap?: boolean;
}

/** Whether this person chose to show on the circle's map. */
export function onMapOf(p: { profile: Profile }): boolean {
  return p.profile.onMap !== false;
}

/** A position that can be drawn (only for people who show on the map). */
export function hasCoords(l?: Loc): l is Loc & { lat: number; lon: number } {
  return !!l && typeof l.lat === 'number' && typeof l.lon === 'number';
}

export interface Loc {
  /** Only when the person shows on the map; otherwise just the place. */
  lat?: number;
  lon?: number;
  acc?: number;
  bat?: number;
  charging?: boolean;
  t: number;
  mode?: 'still' | 'moving' | 'sos';
  place?: string | null;
  since?: number;
}

export interface Person {
  id: string;
  role: 'admin' | 'member' | 'viewer';
  profile: Profile;
  pausedUntil: number;
  loc?: Loc;
  updatedAt?: number;
  me: boolean;
  createdAt: number;
}

export interface Place {
  id: string;
  name: string;
  lat: number;
  lon: number;
  r: number;
  icon?: string;
}

export interface EventBody {
  type: 'arrive' | 'leave' | 'home' | 'okay' | 'onway' | 'sos' | 'sos_end' | 'seen' | 'ping';
  place?: string;
  placeName?: string;
  target?: string;
  lat?: number;
  lon?: number;
  t: number;
  note?: string;
}

export interface CircleEvent extends EventBody {
  id: number;
  memberId: string;
  kind: WireEvent['kind'];
  at: number;
}

export interface DeviceInfo {
  id: string;
  memberId: string;
  platform: string;
  lastSeen: number;
  publicKey: string;
}

export interface CircleView {
  ready: boolean;
  error?: string;
  offline: boolean;
  circleName: string;
  epoch: number;
  historyDays: number;
  telegramKinds: string[];
  telegram: boolean;
  people: Person[];
  places: Place[];
  events: CircleEvent[];
  devices: DeviceInfo[];
  me?: Person;
  sos: CircleEvent[]; // active SOS of others
  mySos: boolean;
  removed: boolean;
}

const palette = ['#E8B48C', '#D9A9BC', '#A9C6D8', '#A8C4A2', '#E3C77D', '#C3B1E1', '#9FC2BC', '#E6A39A'];
export function colorFor(id: string): string {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return palette[h % palette.length];
}
export { palette };

const empty: CircleView = {
  ready: false,
  offline: false,
  circleName: '',
  epoch: 1,
  historyDays: 0,
  telegramKinds: [],
  telegram: false,
  people: [],
  places: [],
  events: [],
  devices: [],
  sos: [],
  mySos: false,
  removed: false,
};

/** ms: how long the note stays (none for a help request, which waits for you). */
export type Toast = { id: number; text: string; tone: 'calm' | 'sos'; memberId?: string; reply?: boolean; ms?: number };

export class Circle {
  view: CircleView = empty;
  api: Api;
  toasts: Toast[] = [];
  private listeners = new Set<() => void>();
  private abort?: AbortController;
  private lastEvent = 0;
  private fence = new Geofence([]);
  private seenSent = new Map<string, number>();
  private toastSeq = 0;
  private lastFix?: { lat: number; lon: number; acc?: number; bat?: number; charging?: boolean; t: number };
  onAlert?: (e: CircleEvent, text: string) => void;
  /** Calm notes: only help requests, answers and asked-for arrivals show up. */
  calm = false;
  /** People someone asked to hear about once they arrive. */
  watching = new Set<string>(loadWatch());
  describe?: (e: CircleEvent) => string | null;

  constructor(public session: Session) {
    this.api = new Api(session.server, session.token);
  }

  subscribe = (f: () => void) => {
    this.listeners.add(f);
    return () => this.listeners.delete(f);
  };
  get = () => this.view;
  private set(v: Partial<CircleView>) {
    this.view = { ...this.view, ...v };
    this.listeners.forEach((f) => f());
  }

  private keyring() {
    return keyringOf(this.session);
  }

  async seal(purpose: Purpose, value: unknown) {
    return this.keyring().seal(purpose, value);
  }

  private async openSafe<T>(purpose: Purpose, sealed: string): Promise<T | null> {
    try {
      return await this.keyring().open<T>(purpose, sealed);
    } catch {
      return null;
    }
  }

  /** Fetch envelopes for epochs this device doesn't have yet. */
  async syncKeys() {
    const k = await this.api.keys();
    const dev = await deviceOf(this.session);
    let s = this.session;
    const candidates: Record<number, Uint8Array> = {};
    for (const [e, w] of Object.entries(k.envelopes)) {
      if (!s.keys[e]) {
        try {
          candidates[Number(e)] = await unwrap(dev, w, s.circleId, Number(e));
        } catch {
          /* not for us */
        }
      }
    }
    if (Object.keys(candidates).length) {
      const trusted = Object.fromEntries(Object.entries(s.keys).map(([e, v]) => [Number(e), unb64u(v)]));
      const all = await acceptKeys(trusted, candidates, k.chain, s.circleId);
      for (const [e, key] of Object.entries(all)) if (!s.keys[e]) s = withKey(s, Number(e), key);
    }
    if (k.epoch > s.epoch && s.keys[k.epoch]) s = { ...s, epoch: k.epoch };
    if (s !== this.session) {
      this.session = s;
      saveSession(s);
      this.pushNativeSession();
    }
    return k;
  }

  async start() {
    try {
      const k = await this.syncKeys();
      await this.load();
      if (k.rotation_needed && this.session.role === 'admin') await this.rotate().catch(() => undefined);
      this.connect();
      this.pushNativeSession();
      if (isNative()) {
        onNative((m) => {
          // The shell seals and sends its own fixes (also in the background);
          // the stream brings them back here like anyone else's.
          if (m.type === 'resume') void this.load();
        });
      }
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) this.set({ removed: true, ready: true });
      else this.set({ error: String(e), ready: true, offline: true });
    }
  }

  stop() {
    this.abort?.abort();
  }

  private pushNativeSession() {
    if (!isNative()) return;
    const s = this.session;
    // The device key lets the phone pick up a new circle key by itself after
    // a rotation (checked against the key chain), even with the app closed.
    const d = s.device;
    const devicePub = d.x && d.y ? b64u(new Uint8Array([4, ...unb64u(d.x), ...unb64u(d.y)])) : undefined;
    toNative({ type: 'session', server: s.server || location.origin, token: s.token, circleId: s.circleId, memberId: s.memberId, epoch: s.epoch, keys: s.keys, role: s.role, deviceD: d.d, devicePub });
  }

  private pushNativeState() {
    if (!isNative()) return;
    toNative({ type: 'places', places: this.view.places.map(({ id, name, lat, lon, r }) => ({ id, name, lat, lon, r })) });
    toNative({ type: 'people', people: Object.fromEntries(this.view.people.map((p) => [p.id, p.profile.name])), lang: getLang() });
    if (this.view.me) toNative({ type: 'sharing', paused: this.isPaused(this.view.me), onMap: onMapOf(this.view.me) });
  }

  isPaused(p: Person) {
    return p.pausedUntil === -1 || p.pausedUntil > Date.now() / 1000;
  }

  async load() {
    const snap: Snapshot = await this.api.snapshot();
    const people = await Promise.all(snap.members.map((m) => this.person(m, snap.me)));
    for (const l of snap.locations) {
      const p = people.find((x) => x.id === l.member_id);
      if (p) await this.applyLocation(p, l);
    }
    const places = (await Promise.all(snap.places.map((p) => this.place(p)))).filter((p): p is Place => !!p);
    const name = (await this.openSafe<string>('circle', snap.circle.name_enc)) ?? '';
    this.fence.places = places;
    const events = await this.api.events(0);
    const decoded = (await Promise.all(events.map((e) => this.event(e)))).filter((e): e is CircleEvent => !!e);
    this.lastEvent = events.at(-1)?.id ?? this.lastEvent;
    this.set({
      ready: true,
      offline: false,
      error: undefined,
      circleName: name,
      epoch: snap.circle.epoch,
      historyDays: snap.circle.history_days,
      telegramKinds: snap.circle.telegram_kinds,
      telegram: snap.telegram,
      people: sortPeople(people),
      me: people.find((p) => p.me),
      places,
      events: decoded,
      devices: snap.devices.map((d) => ({ id: d.id, memberId: d.member_id, platform: d.platform, lastSeen: d.last_seen, publicKey: d.public_key })),
      ...sosState(decoded, snap.me),
    });
    this.pushNativeState();
  }

  private async person(m: WireMember, me: string): Promise<Person> {
    const profile = (await this.openSafe<Profile>('profile', m.profile_enc)) ?? { name: '…', color: colorFor(m.id) };
    if (!profile.color) profile.color = colorFor(m.id);
    return { id: m.id, role: m.role, profile, pausedUntil: m.paused_until, me: m.id === me, createdAt: m.created_at };
  }

  private async applyLocation(p: Person, l: WireLocation) {
    const loc = await this.openSafe<Loc>('location', l.data);
    if (loc) {
      p.loc = loc;
      // The server's clock says when it arrived; the sealed time says when it
      // was taken. Trust the older one, so a replayed old position never
      // looks fresh.
      p.updatedAt = typeof loc.t === 'number' && loc.t > 0 ? Math.min(l.updated_at, loc.t) : l.updated_at;
    }
  }

  private async place(p: WirePlace): Promise<Place | null> {
    const body = await this.openSafe<Omit<Place, 'id'>>('place', p.data);
    return body ? { id: p.id, ...body } : null;
  }

  private async event(e: WireEvent): Promise<CircleEvent | null> {
    const body = await this.openSafe<EventBody>('event', e.data);
    // As for locations: the older of the server's time and the sealed time.
    return body ? { ...body, id: e.id, memberId: e.member_id, kind: e.kind, at: typeof body.t === 'number' && body.t > 0 ? Math.min(e.created_at, body.t) : e.created_at } : null;
  }

  private connect() {
    this.abort?.abort();
    const ac = new AbortController();
    this.abort = ac;
    const run = async (delay: number) => {
      if (ac.signal.aborted) return;
      try {
        await this.api.stream((m) => void this.onMessage(m), ac.signal);
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) {
          this.set({ removed: true });
          return;
        }
      }
      if (ac.signal.aborted) return;
      this.set({ offline: true });
      setTimeout(async () => {
        try {
          await this.syncKeys();
          await this.load();
        } catch {
          /* still offline */
        }
        void run(Math.min(delay * 2, 30000));
      }, delay);
    };
    void run(2000);
  }

  private async onMessage(m: { type: string; data: unknown }) {
    const v = this.view;
    switch (m.type) {
      case 'location': {
        const l = m.data as WireLocation;
        const people = v.people.map((p) => ({ ...p }));
        const p = people.find((x) => x.id === l.member_id);
        if (p) await this.applyLocation(p, l);
        this.set({ people, offline: false });
        break;
      }
      case 'location_removed': {
        const id = (m.data as { member_id: string }).member_id;
        this.set({ people: v.people.map((p) => (p.id === id ? { ...p, loc: undefined } : p)) });
        break;
      }
      case 'member': {
        const wm = m.data as WireMember;
        const np = await this.person(wm, this.session.memberId);
        const old = v.people.find((p) => p.id === wm.id);
        if (old) {
          np.loc = this.isPaused(np) ? undefined : old.loc;
          np.updatedAt = old.updatedAt;
        }
        const people = sortPeople(old ? v.people.map((p) => (p.id === wm.id ? np : p)) : [...v.people, np]);
        this.set({ people, me: people.find((p) => p.me) });
        this.pushNativeState();
        break;
      }
      case 'member_removed': {
        const id = (m.data as { id: string }).id;
        if (id === this.session.memberId) {
          this.set({ removed: true });
          return;
        }
        this.set({ people: v.people.filter((p) => p.id !== id) });
        break;
      }
      case 'place': {
        const pl = await this.place(m.data as WirePlace);
        if (!pl) break;
        const places = v.places.some((p) => p.id === pl.id) ? v.places.map((p) => (p.id === pl.id ? pl : p)) : [...v.places, pl];
        this.fence.places = places;
        this.set({ places });
        this.pushNativeState();
        break;
      }
      case 'place_removed': {
        const id = (m.data as { id: string }).id;
        const places = v.places.filter((p) => p.id !== id);
        this.fence.places = places;
        this.set({ places });
        this.pushNativeState();
        break;
      }
      case 'event': {
        const we = m.data as WireEvent;
        if (we.id <= this.lastEvent) break;
        this.lastEvent = we.id;
        const e = await this.event(we);
        if (!e) break;
        const events = [...v.events, e];
        this.set({ events, ...sosState(events, this.session.memberId) });
        if (e.memberId !== this.session.memberId) this.notify(e);
        break;
      }
      case 'key':
      case 'rotation_needed': {
        const k = await this.syncKeys();
        if (k.rotation_needed && this.session.role === 'admin') await this.rotate().catch(() => undefined);
        await this.load();
        break;
      }
      case 'circle':
      case 'device':
        await this.load();
        break;
      case 'circle_deleted':
        this.set({ removed: true });
        break;
    }
  }

  /** "Let me know when they arrive": a one-time note, then it forgets. */
  watchArrival(memberId: string, on = true) {
    if (on) this.watching.add(memberId);
    else this.watching.delete(memberId);
    saveWatch(this.watching);
    this.set({});
  }

  private notify(e: CircleEvent) {
    const text = this.describe?.(e);
    if (!text) return;
    const arrived = e.type === 'arrive' || e.type === 'home';
    if (arrived && this.watching.has(e.memberId)) {
      this.watching.delete(e.memberId);
      saveWatch(this.watching);
    } else if (this.calm && ['arrive', 'leave', 'home', 'onway', 'seen'].includes(e.type)) {
      return;
    }
    // Someone asked how you are: the note offers a one-tap answer.
    const reply = e.type === 'ping' && e.target === this.session.memberId;
    const ms = e.type === 'sos' ? undefined : reply ? 30000 : 8000;
    const toast: Toast = { id: ++this.toastSeq, text, tone: e.type === 'sos' ? 'sos' : 'calm', memberId: e.memberId, reply, ms };
    // Once someone is okay again, their help request no longer needs to shout.
    const rest = e.type === 'sos_end' ? this.toasts.filter((x) => !(x.tone === 'sos' && x.memberId === e.memberId)) : this.toasts;
    this.toasts = [...rest, toast].slice(-3);
    this.set({});
    this.onAlert?.(e, text);
    if (ms) setTimeout(() => this.dismissToast(toast.id), ms);
  }

  /** A short calm note of our own, such as "no connection". */
  say(text: string, ms = 6000) {
    const toast: Toast = { id: ++this.toastSeq, text, tone: 'calm', ms };
    this.toasts = [...this.toasts, toast].slice(-3);
    this.set({});
    setTimeout(() => this.dismissToast(toast.id), toast.ms);
  }

  dismissToast(id: number) {
    this.toasts = this.toasts.filter((t) => t.id !== id);
    this.set({});
  }

  // ---- actions ----

  async shareLocation(fix: { lat: number; lon: number; acc?: number; bat?: number; charging?: boolean; t: number }) {
    const me = this.view.me;
    if (!me || me.role === 'viewer' || this.isPaused(me)) return;
    const changes = this.fence.changes(fix);
    const prev = me.loc;
    const moving = hasCoords(prev) ? distanceMoved(prev, fix) > 80 : this.lastFix ? distanceMoved(this.lastFix, fix) > 80 : false;
    this.lastFix = { ...fix };
    // In an SOS the position always goes along, map or not.
    const map = onMapOf(me) || this.view.mySos;
    const loc: Loc = {
      // Arrivals only: the circle learns the place ("At School"), never coordinates.
      lat: map ? round(fix.lat) : undefined,
      lon: map ? round(fix.lon) : undefined,
      acc: map && fix.acc ? Math.round(fix.acc) : undefined,
      bat: fix.bat,
      charging: fix.charging,
      t: fix.t,
      mode: this.view.mySos ? 'sos' : moving ? 'moving' : 'still',
      place: this.fence.current,
      since: this.fence.current ? this.fence.since || fix.t : undefined,
    };
    await this.api.putLocation(await this.seal('location', loc));
    if (isNative()) return; // the phone app sends its own
    for (const change of changes) {
      const pl = this.view.places.find((p) => p.id === change.place);
      await this.sendEvent('alert', { type: change.type, place: change.place, placeName: pl?.name, t: fix.t });
    }
  }

  async sendEvent(kind: WireEvent['kind'], body: EventBody) {
    return this.api.addEvent(kind, await this.seal('event', body));
  }

  /** The place you're at, when it's one marked with the home icon. */
  homeNow(): string | null {
    const at = this.view.me?.loc?.place;
    return at && this.view.places.find((p) => p.id === at)?.icon === 'home' ? at : null;
  }

  /** "I'm home" at a home place, "I'm okay" anywhere else. */
  async imHome() {
    const home = this.homeNow();
    await this.sendEvent('alert', { type: home ? 'home' : 'okay', place: home ?? undefined, t: now() });
  }

  /** The circle's home place, when one is marked with the home icon. */
  homePlace() {
    return this.view.places.find((p) => p.icon === 'home') ?? null;
  }

  /** "On my way home": a note you choose to send; the arrive note follows on its own. */
  async onMyWay() {
    const home = this.homePlace();
    await this.sendEvent('alert', { type: 'onway', place: home?.id, placeName: home?.name, t: now() });
  }

  async okay() {
    await this.sendEvent('alert', { type: 'okay', t: now() });
  }

  async ping(memberId: string) {
    await this.sendEvent('ping', { type: 'ping', target: memberId, t: now() });
  }

  /** Tell someone their position was opened ("who sees me"). At most every 10 minutes per person. */
  async seen(memberId: string) {
    if (memberId === this.session.memberId) return;
    const last = this.seenSent.get(memberId) ?? 0;
    if (Date.now() - last < 10 * 60 * 1000) return;
    this.seenSent.set(memberId, Date.now());
    await this.sendEvent('seen', { type: 'seen', target: memberId, t: now() }).catch(() => undefined);
  }

  async sos(active: boolean) {
    const l = this.view.me?.loc;
    await this.sendEvent(active ? 'sos' : 'alert', { type: active ? 'sos' : 'sos_end', lat: l?.lat, lon: l?.lon, t: now() });
    if (isNative()) toNative({ type: 'sos', active });
    this.set({ mySos: active });
  }

  async setPause(until: number) {
    await this.api.setPause(until);
    if (isNative()) toNative({ type: 'sharing', paused: until !== 0, onMap: this.view.me ? onMapOf(this.view.me) : false });
  }

  async saveProfile(p: Profile) {
    await this.api.putProfile(await this.seal('profile', p));
  }

  /** Show me on the map, or arrivals only. Turning it off also takes the
   * last position off the map right away. */
  async setOnMap(on: boolean) {
    const me = this.view.me;
    if (!me) return;
    await this.saveProfile({ ...me.profile, onMap: on });
    if (isNative()) toNative({ type: 'sharing', paused: this.isPaused(me), onMap: on });
    // Off: replace the last position with one that has no coordinates, even
    // if our own copy hasn't caught up with the last fix yet.
    if (!on && (me.loc || this.lastFix) && !this.isPaused(me)) {
      const { lat: _a, lon: _b, acc: _c, ...rest } = me.loc ?? { t: this.lastFix!.t };
      await this.api.putLocation(await this.seal('location', rest));
    }
    await this.load();
    // On again: show up right away from the last fix this browser had.
    if (on && this.lastFix && !isNative()) await this.shareLocation(this.lastFix).catch(() => undefined);
  }

  async savePlace(p: Omit<Place, 'id'> & { id?: string }) {
    const { id, ...body } = p;
    const data = await this.seal('place', body);
    return id ? this.api.putPlace(id, data) : this.api.addPlace(data);
  }

  async renameCircle(name: string) {
    await this.api.patchCircle({ name_enc: await this.seal('circle', name) });
  }

  /** New key for everyone still in the circle, after someone left. */
  async rotate() {
    const snap = await this.api.snapshot();
    const from = snap.circle.epoch;
    const to = from + 1;
    const key = newCircleKey();
    const prev = keyringOf(this.session).keys.get(from);
    if (!prev) throw new Error('missing the current key');
    const chain = await chainLink(prev, from, key, this.session.circleId);
    const envelopes: Record<string, string> = {};
    for (const d of snap.devices) envelopes[d.id] = await wrap(key, d.public_key, this.session.circleId, to);
    // Keep the recovery code able to open the new key.
    if (snap.recovery_key) envelopes.recovery = await wrap(key, snap.recovery_key, this.session.circleId, to);
    await this.api.rotate({ from_epoch: from, to_epoch: to, envelopes, chain });
    this.session = withKey(this.session, to, key);
    saveSession(this.session);
    this.pushNativeSession();
  }

  async newRecoveryCode(code: string) {
    const s = this.session;
    const key = keyringOf(s).current();
    await this.api.putRecovery(await makeRecoveryKey(code, key, s.epoch, s.circleId));
  }

  sessionKeyB64() {
    return b64u(this.keyring().current());
  }

  epochOf(sealed: string) {
    return epochOf(sealed);
  }
}

function round(x: number) {
  return Math.round(x * 1e5) / 1e5;
}
function now() {
  return Math.floor(Date.now() / 1000);
}
function distanceMoved(a: { lat: number; lon: number }, b: { lat: number; lon: number }) {
  const dy = (a.lat - b.lat) * 111000;
  const dx = (a.lon - b.lon) * 111000 * Math.cos((a.lat * Math.PI) / 180);
  return Math.hypot(dx, dy);
}

function sortPeople(p: Person[]): Person[] {
  return [...p].sort((a, b) => (a.me === b.me ? a.createdAt - b.createdAt : a.me ? 1 : -1));
}

function sosState(events: CircleEvent[], me: string): Pick<CircleView, 'sos' | 'mySos'> {
  const open = new Map<string, CircleEvent>();
  const cutoff = Date.now() / 1000 - 6 * 3600;
  for (const e of events) {
    if (e.at < cutoff) continue;
    if (e.type === 'sos') open.set(e.memberId, e);
    if (e.type === 'sos_end' || e.type === 'okay') open.delete(e.memberId);
  }
  return { sos: [...open.values()].filter((e) => e.memberId !== me), mySos: open.has(me) };
}

let current: Circle | null = null;
export function setCircle(c: Circle | null) {
  current?.stop();
  current = c;
}
export function getCircle() {
  return current;
}

export function useCircle(c: Circle): CircleView {
  return useSyncExternalStore(c.subscribe, c.get);
}

function loadWatch(): string[] {
  try {
    return JSON.parse(localStorage.getItem('eh.watch') ?? '[]');
  } catch {
    return [];
  }
}

function saveWatch(s: Set<string>) {
  try {
    localStorage.setItem('eh.watch', JSON.stringify([...s]));
  } catch {
    /* private mode */
  }
}
