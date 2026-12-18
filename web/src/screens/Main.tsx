import { useEffect, useMemo, useState } from 'react';
import { ago, formatTime, setLang, t, useLang, type Lang } from '../i18n';
import { Avatar, Button, Chip, Icon, Sheet, Toasts } from '../components/ui';
import { MapView } from '../map/MapView';
import type { Theme, TileInfo } from '../map/style';
import { failureKind } from '../lib/api';
import { isNative, onNative, toNative } from '../lib/native';
import { loadPrefs, savePrefs, type Prefs } from '../lib/session';
import { hasCoords, useCircle, type Circle, type CircleEvent, type Person } from '../lib/state';
import { statusOf } from '../lib/status';
import { remember } from '../lib/suggest';
import { CircleTab, InviteSheet, ScanSheet } from './CircleTab';
import { MeTab } from './MeTab';
import { PlacesScreen } from './Places';
import { SettingsScreen } from './Settings';
import { SimpleScreen } from './Simple';
import { SosScreen } from './Sos';

export type Overlay = null | 'places' | 'settings' | 'sos' | 'invite' | 'scan';

export function describeEvent(c: Circle, e: CircleEvent): string | null {
  const who = c.view.people.find((p) => p.id === e.memberId)?.profile.name ?? '…';
  const place = e.placeName ?? c.view.places.find((p) => p.id === e.place)?.name ?? '';
  switch (e.type) {
    case 'arrive':
      return t('alertArrived', { name: who, place });
    case 'leave':
      return t('alertLeft', { name: who, place });
    case 'home':
      return t('alertHome', { name: who });
    case 'okay':
      return t('alertOkay', { name: who });
    case 'onway':
      return t('alertOnWay', { name: who });
    case 'sos':
      return t('sosFrom', { name: who });
    case 'sos_end':
      return t('alertSosEnd', { name: who });
    case 'ping':
      return e.target === c.session.memberId ? t('alertPing', { name: who }) : null;
    default:
      return null;
  }
}

/** "Today: Anna arrived at School, Luca is home." Only today's arrivals, one line per person. */
export function daySummary(c: Circle): string {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const last = new Map<string, CircleEvent>();
  for (const e of c.view.events) {
    if (e.at < start.getTime() / 1000 || e.memberId === c.session.memberId) continue;
    if (e.type === 'arrive' || e.type === 'home' || e.type === 'okay') last.set(e.memberId, e);
  }
  if (!last.size) return t('summaryQuiet');
  const lines = [...last.values()].map((e) => describeEvent(c, e)).filter(Boolean);
  return `${t('summaryTitle')} ${lines.join(' · ')}`;
}

/** A browser note. Phones' browsers only allow notes through the service worker. */
async function showNote(body: string, tag?: string) {
  const opts = { body, tag, icon: '/icon-192.png' };
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) await reg.showNotification('EveryoneHome', opts);
    else new Notification('EveryoneHome', opts);
  } catch {
    /* not allowed here */
  }
}

function useTheme(pref: Prefs['map']): Theme {
  const [dark, setDark] = useState(() => matchMedia('(prefers-color-scheme: dark)').matches);
  useEffect(() => {
    const m = matchMedia('(prefers-color-scheme: dark)');
    const f = () => setDark(m.matches);
    m.addEventListener('change', f);
    return () => m.removeEventListener('change', f);
  }, []);
  const theme = pref === 'auto' ? (dark ? 'dark' : 'light') : pref;
  useEffect(() => {
    if (pref === 'auto') document.documentElement.removeAttribute('data-theme');
    else document.documentElement.setAttribute('data-theme', pref);
  }, [pref]);
  return theme;
}

export function Main({ circle, info, onSignedOut }: { circle: Circle; info: TileInfo; onSignedOut: () => void }) {
  const lang = useLang();
  const v = useCircle(circle);
  const [tab, setTab] = useState<'map' | 'me' | 'circle'>('map');
  const [overlay, setOverlay] = useState<Overlay>(null);
  const [selected, setSelectedState] = useState<string | null>(null);
  // The people panel: open on wide screens, folded on phones; remembered.
  const [listOpen, setListOpen] = useState(() => {
    const kept = localStorage.getItem('eh.peopleOpen');
    return kept === null ? window.innerWidth >= 900 : kept === '1';
  });
  const toggleList = (open = !listOpen) => {
    setListOpen(open);
    localStorage.setItem('eh.peopleOpen', open ? '1' : '0');
  };
  const setSelected = (id: string | null) => {
    setSelectedState(id);
    if (id) setListOpen(true);
  };
  const [prefs, setPrefsState] = useState<Prefs>(loadPrefs);
  const theme = useTheme(prefs.map);
  const setPrefs = (p: Prefs) => {
    savePrefs(p);
    setPrefsState(p);
  };

  // While you're asking for help yourself, "I'm okay" would end that for
  // everyone, so the one-tap answer is offered only outside SOS.
  const reply = v.mySos
    ? undefined
    : {
        label: circle.homeNow() ? t('meImHome') : t('meImOkay'),
        run: async (id: number) => {
          try {
            await circle.imHome();
            circle.dismissToast(id);
          } catch (e) {
            circle.say(failureKind(e) === 'offline' ? t('errorOffline') : t('errorGeneric'));
          }
        },
      };

  useEffect(() => {
    circle.describe = (e) => describeEvent(circle, e);
    circle.onAlert = (e, text) => {
      if (!isNative() && 'Notification' in window && Notification.permission === 'granted' && document.hidden) void showNote(text, e.type === 'sos' ? 'sos' : undefined);
    };
  }, [circle]);

  // The simple-mode flag lives in the profile so the phone and a helper agree.
  useEffect(() => {
    if (v.me && v.me.profile.simple !== undefined && v.me.profile.simple !== prefs.simple) setPrefs({ ...prefs, simple: !!v.me.profile.simple });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [v.me?.profile.simple]);

  // Browser sharing (the apps share in the background on their own). It
  // restarts after a pause, so the circle sees you again right away.
  const [, wake] = useState(0);
  const [demoSeen, setDemoSeen] = useState(false);
  const pausedNow = v.me ? circle.isPaused(v.me) : false;
  // A timed pause ends on its own: re-render when it does.
  const pauseEnds = pausedNow && v.me && v.me.pausedUntil > 0 ? v.me.pausedUntil : 0;
  useEffect(() => {
    if (!pauseEnds) return;
    const ms = Math.max(0, pauseEnds * 1000 - Date.now()) + 500;
    const id = setTimeout(() => wake((n) => n + 1), Math.min(ms, 2 ** 31 - 1));
    return () => clearTimeout(id);
  }, [pauseEnds]);
  useEffect(() => {
    if (isNative() || !prefs.shareFromBrowser || pausedNow || !navigator.geolocation) return;
    const id = navigator.geolocation.watchPosition(
      (pos) => {
        remember({ lat: pos.coords.latitude, lon: pos.coords.longitude });
        void circle.shareLocation({ lat: pos.coords.latitude, lon: pos.coords.longitude, acc: pos.coords.accuracy, t: Math.floor(pos.timestamp / 1000) }).catch(() => undefined);
      },
      () => undefined,
      { enableHighAccuracy: false, maximumAge: 60000 },
    );
    return () => navigator.geolocation.clearWatch(id);
  }, [prefs.shareFromBrowser, pausedNow, circle]);

  useEffect(() => {
    if (!isNative()) return;
    return onNative((m) => {
      if (m.type === 'resume') void circle.load();
    });
  }, [circle]);

  // Calm notes are a choice of this device.
  useEffect(() => {
    circle.calm = prefs.calm;
  }, [circle, prefs.calm]);

  // A private diary of where *I* was, kept only here, for suggested places.
  const myLoc = v.me?.loc;
  useEffect(() => {
    if (hasCoords(myLoc)) remember(myLoc);
  }, [myLoc?.lat, myLoc?.lon]); // eslint-disable-line react-hooks/exhaustive-deps

  // The evening summary: once a day, after the chosen time, one calm note.
  useEffect(() => {
    if (!prefs.summaryAt) return;
    const tick = () => {
      const now = new Date();
      const [h, m] = prefs.summaryAt.split(':').map(Number);
      const due = new Date(now);
      due.setHours(h, m, 0, 0);
      const day = now.toDateString();
      if (now < due || localStorage.getItem('eh.summaryDay') === day) return;
      localStorage.setItem('eh.summaryDay', day);
      const text = daySummary(circle);
      circle.say(text, 20000);
      if (!isNative() && 'Notification' in window && Notification.permission === 'granted') void showNote(text, 'summary');
    };
    tick();
    const id = setInterval(tick, 60000);
    return () => clearInterval(id);
  }, [circle, prefs.summaryAt]);

  useEffect(() => {
    if (v.removed) onSignedOut();
  }, [v.removed, onSignedOut]);

  useEffect(() => {
    if (selected) void circle.seen(selected);
  }, [selected, circle]);

  const sosIds = v.sos.map((s) => s.memberId);
  const others = v.people.filter((p) => !p.me);
  const sel = v.people.find((p) => p.id === selected) ?? null;

  if (!v.ready) return <p className="page muted">{t('loading')}</p>;

  if (prefs.simple && overlay !== 'settings')
    return (
      <>
        <SimpleScreen circle={circle} view={v} info={info} theme={theme} onSettings={() => setOverlay('settings')} onSos={() => setOverlay('sos')} />
        {overlay === 'sos' && <SosScreen circle={circle} view={v} onClose={() => setOverlay(null)} />}
        <Toasts items={circle.toasts} onClose={(id) => circle.dismissToast(id)} reply={reply} />
      </>
    );

  return (
    <div className="app" lang={lang}>
      <Toasts items={circle.toasts} onClose={(id) => circle.dismissToast(id)} reply={reply} />
      <div className="app-body">
        {tab === 'map' && (
          <>
            <MapView info={info} theme={theme} people={v.people} places={v.places} selected={selected} sos={sosIds} onPick={setSelected} layout={`${listOpen || !!sel}-${demoSeen}`} />
            <div className="overlay-top">
              <div className="stack" style={{ gap: 8, minWidth: 0, alignItems: 'flex-start' }}>
                <div className="glass">
                  <div className="circle-title">{v.circleName}</div>
                  <div className="small muted">{sosIds.length ? t('sosActive', { name: v.people.find((p) => p.id === sosIds[0])?.profile.name ?? '' }) : others.length ? t('allWell') : t('noOneYet')}</div>
                </div>
                {others.length > 0 && !v.people.some((p) => hasCoords(p.loc)) && (
                  <div className="glass small" role="note">
                    {t('mapNobody')}
                  </div>
                )}
                {info.demoHours && !demoSeen && (
                  <div className="glass demo-note small" role="note">
                    <span>{t('demoNote', { hours: Math.round(info.demoHours) })}</span>
                    <button className="icon-btn" aria-label={t('close')} onClick={() => setDemoSeen(true)}>
                      <Icon name="close" />
                    </button>
                  </div>
                )}
              </div>
              <button className="sos-fab" onClick={() => setOverlay('sos')}>
                {t('sos')}
                <span className="sr-only">, {t('simpleHelp')}</span>
              </button>
            </div>
            <Sheet
              label={t('circleMembers')}
              open={listOpen || !!sel}
              onToggle={() => {
                if (sel) setSelectedState(null);
                toggleList(!(listOpen || sel));
              }}
              summary={
                <>
                  <span className="faces">
                    {v.people.slice(0, 5).map((p) => (
                      <Avatar key={p.id} name={p.profile.name} color={p.profile.color} emoji={p.profile.emoji} size={34} paused={circle.isPaused(p)} />
                    ))}
                  </span>
                  <span className="grow person-name">{t('sheetPeople', { n: v.people.length })}</span>
                </>
              }
            >
              {sel ? (
                <PersonDetail circle={circle} person={sel} onClose={() => setSelected(null)} sos={sosIds} />
              ) : (
                <ul className="list" style={{ border: 0 }}>
                  {v.people.map((p) => (
                    <li key={p.id} style={{ border: 0 }}>
                      <button className="person-row" onClick={() => setSelected(p.id)}>
                        <Avatar name={p.profile.name} color={p.profile.color} emoji={p.profile.emoji} paused={circle.isPaused(p)} />
                        <span className="grow">
                          <span className="person-name" style={{ display: 'block' }}>
                            {p.profile.name}
                            {p.me ? ` (${t('you')})` : ''}
                          </span>
                          <span className="person-status">{statusOf(p, v.places, sosIds)}</span>
                        </span>
                        <span className="tiny">{p.updatedAt && !circle.isPaused(p) ? ago(p.updatedAt) : ''}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </Sheet>
          </>
        )}
        {tab === 'me' && <MeTab circle={circle} view={v} prefs={prefs} setPrefs={setPrefs} />}
        {tab === 'circle' && <CircleTab circle={circle} view={v} open={setOverlay} />}
        {v.offline && <div className="offline">{t('offline')}</div>}
      </div>
      <nav className="tabbar" aria-label="Tabs">
        {(
          [
            ['map', 'map', t('tabMap')],
            ['me', 'me', t('tabMe')],
            ['circle', 'circle', t('tabCircle')],
          ] as const
        ).map(([id, icon, label]) => (
          <button key={id} className="tab" aria-current={tab === id ? 'page' : undefined} onClick={() => setTab(id)}>
            <Icon name={icon} size={24} />
            {label}
          </button>
        ))}
      </nav>
      {overlay === 'places' && <PlacesScreen circle={circle} view={v} info={info} theme={theme} onClose={() => setOverlay(null)} />}
      {overlay === 'settings' && <SettingsScreen circle={circle} view={v} prefs={prefs} setPrefs={setPrefs} setLang={(l: Lang) => setLang(l)} onClose={() => setOverlay(null)} onSignedOut={onSignedOut} />}
      {overlay === 'sos' && <SosScreen circle={circle} view={v} onClose={() => setOverlay(null)} />}
      {overlay === 'invite' && <InviteSheet circle={circle} view={v} onClose={() => setOverlay(null)} />}
      {overlay === 'scan' && <ScanSheet circle={circle} onClose={() => setOverlay(null)} />}
    </div>
  );
}

function PersonDetail({ circle, person, onClose, sos }: { circle: Circle; person: Person; onClose: () => void; sos: string[] }) {
  const v = useCircle(circle);
  const [asked, setAsked] = useState(false);
  const day = useMemo(() => {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    return v.events
      .filter((e) => e.memberId === person.id && e.at >= start.getTime() / 1000 && (e.type === 'arrive' || e.type === 'leave' || e.type === 'home'))
      .map((e) => ({ id: e.id, place: e.placeName ?? v.places.find((p) => p.id === e.place)?.name ?? '', type: e.type, at: e.at }));
  }, [v.events, v.places, person.id]);
  return (
    <div className="stack" style={{ paddingTop: 4 }}>
      <div className="row">
        <Avatar name={person.profile.name} color={person.profile.color} emoji={person.profile.emoji} size={52} paused={circle.isPaused(person)} />
        <div className="grow">
          <h2>{person.profile.name}</h2>
          <div className="person-status">
            {statusOf(person, v.places, sos)}
            {person.updatedAt && !circle.isPaused(person) ? ` · ${ago(person.updatedAt)}` : ''}
            {person.loc?.bat !== undefined ? ` · ${t('battery', { n: person.loc.bat })}` : ''}
          </div>
        </div>
        <button className="icon-btn" aria-label={t('close')} onClick={onClose}>
          <Icon name="close" />
        </button>
      </div>
      {day.length > 0 && (
        <>
          <span className="label">{t('todayRibbon')}</span>
          <ol className="ribbon">
            {day.map((d) => (
              <li key={d.id}>
                <span className="dot" />
                <span>
                  <strong style={{ fontWeight: 600 }}>{d.place}</strong> <span className="muted">{formatTime(d.at)}</span>
                </span>
              </li>
            ))}
          </ol>
        </>
      )}
      {!person.me && (
        <div className="row">
          {person.profile.phone && (
            <a className="btn btn-secondary grow" href={`tel:${person.profile.phone}`}>
              <Icon name="phone" /> {t('call')}
            </a>
          )}
          <Button
            variant="secondary"
            className="grow"
            disabled={asked}
            onClick={async () => {
              await circle.ping(person.id);
              setAsked(true);
            }}
          >
            <Icon name="chat" /> {asked ? t('asked') : t('askHowYouAre')}
          </Button>
        </div>
      )}
      {!person.me && !circle.isPaused(person) && (
        <Button variant="ghost" aria-pressed={circle.watching.has(person.id)} onClick={() => circle.watchArrival(person.id, !circle.watching.has(person.id))}>
          <Icon name={circle.watching.has(person.id) ? 'check' : 'pin'} /> {circle.watching.has(person.id) ? t('watchOn', { name: person.profile.name }) : t('watchAsk', { name: person.profile.name })}
        </Button>
      )}
      {hasCoords(person.loc) && !person.me && (
        <a className="btn btn-ghost" href={`geo:${person.loc.lat},${person.loc.lon}`} onClick={(e) => {
          if (isNative()) {
            e.preventDefault();
            toNative({ type: 'open', url: `geo:${person.loc!.lat},${person.loc!.lon}` });
          }
        }}>
          {t('directions')}
        </a>
      )}
    </div>
  );
}

export { Chip };
