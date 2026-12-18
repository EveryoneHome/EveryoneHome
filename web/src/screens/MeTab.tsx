import { useEffect, useMemo, useState } from 'react';
import { t } from '../i18n';
import { Avatar, Button, Card, Chip, Icon } from '../components/ui';
import { isNative, nativePlatform, onNative, toNative, type FromNative } from '../lib/native';
import type { Prefs } from '../lib/session';
import { onMapOf, type Circle, type CircleView } from '../lib/state';
import { statusOf } from '../lib/status';
import { dismissSuggestion, loadDiary, loadDismissed, suggestPlaces } from '../lib/suggest';

export function MeTab({ circle, view, prefs, setPrefs }: { circle: Circle; view: CircleView; prefs: Prefs; setPrefs: (p: Prefs) => void }) {
  const me = view.me!;
  const paused = circle.isPaused(me);
  const [sent, setSent] = useState(false);
  const [onWaySent, setOnWaySent] = useState(false);
  // The box follows the tap right away; the circle catches up a moment later.
  const [mapWant, setMapWant] = useState<boolean | null>(null);
  const others = view.people.filter((p) => !p.me);
  const looked = useMemo(() => {
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const counts = new Map<string, number>();
    for (const e of view.events) if (e.type === 'seen' && e.target === me.id && e.at >= start.getTime() / 1000) counts.set(e.memberId, (counts.get(e.memberId) ?? 0) + 1);
    return [...counts.entries()].map(([id, n]) => ({ name: view.people.find((p) => p.id === id)?.profile.name ?? '…', n }));
  }, [view.events, view.people, me.id]);

  // A gentle idea, worked out on this device from its own diary.
  const [skip, setSkip] = useState(0);
  const idea = useMemo(
    () => (me.role === 'viewer' ? undefined : suggestPlaces(loadDiary(), view.places, loadDismissed())[0]),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [view.places, me.role, skip],
  );
  const [ideaName, setIdeaName] = useState('');
  useEffect(() => setIdeaName(idea ? (idea.kind === 'home' ? t('placeHome') : t('suggestDayName')) : ''), [idea?.lat, idea?.lon, idea?.kind]); // eslint-disable-line react-hooks/exhaustive-deps

  const pauseUntil = (kind: '1h' | 'tonight' | 'forever') => {
    const now = new Date();
    if (kind === 'forever') return -1;
    if (kind === '1h') return Math.floor(now.getTime() / 1000) + 3600;
    const tonight = new Date(now);
    tonight.setHours(20, 0, 0, 0);
    if (tonight <= now) tonight.setDate(tonight.getDate() + 1);
    return Math.floor(tonight.getTime() / 1000);
  };

  return (
    <div className="scroll">
      <div className="scroll-inner">
        <div className="row">
          <Avatar name={me.profile.name} color={me.profile.color} emoji={me.profile.emoji} size={64} paused={paused} />
          <div className="grow">
            <h1 style={{ fontSize: 24 }}>{me.profile.name}</h1>
            <div className="muted small">
              {me.role === 'viewer'
                ? t('statusViewer')
                : paused
                  ? t('mePausedNobody')
                  : `${statusOf(me, view.places)} · ${others.length === 1 ? t('meSharingWithOne') : t('meSharingWith', { n: others.length })}`}
            </div>
          </div>
        </div>
        {me.role !== 'viewer' && (
          <Button
            big
            onClick={async () => {
              await circle.imHome();
              setSent(true);
              setTimeout(() => setSent(false), 4000);
            }}
          >
            <Icon name={sent ? 'check' : circle.homeNow() ? 'home' : 'heart'} /> {sent ? t('meSent') : circle.homeNow() ? t('meImHome') : t('meImOkay')}
          </Button>
        )}
        {me.role !== 'viewer' && !paused && circle.homePlace() && !circle.homeNow() && (
          <Button
            variant="secondary"
            onClick={async () => {
              await circle.onMyWay();
              setOnWaySent(true);
              setTimeout(() => setOnWaySent(false), 4000);
            }}
          >
            <Icon name={onWaySent ? 'check' : 'home'} /> {onWaySent ? t('meSent') : t('meOnWay')}
          </Button>
        )}
        {me.role !== 'viewer' && (
          <Card>
            <label className="row" style={{ minHeight: 44, alignItems: 'flex-start' }}>
              <input
                type="checkbox"
                checked={mapWant ?? onMapOf(me)}
                onChange={async (e) => {
                  const on = e.target.checked;
                  setMapWant(on);
                  try {
                    await circle.setOnMap(on);
                  } finally {
                    setMapWant(null);
                  }
                }}
                style={{ width: 24, height: 24, accentColor: 'var(--teal)', marginTop: 2 }}
              />
              <span className="grow">
                <strong>{t('onMapTitle')}</strong>
                <span className="tiny" style={{ display: 'block' }}>
                  {mapWant ?? onMapOf(me) ? t('onMapOnHelp') : t('onMapOffHelp')}
                </span>
              </span>
            </label>
          </Card>
        )}
        {idea && !paused && (
          <Card>
            <div className="stack">
              <span style={{ fontWeight: 600 }}>{idea.kind === 'home' ? t('suggestHome') : t('suggestDay')}</span>
              <span className="small muted">{t('suggestWhy', { n: idea.days })}</span>
              <input className="input" aria-label={t('placeName')} value={ideaName} onChange={(e) => setIdeaName(e.target.value)} />
              <div className="row">
                <Button
                  className="grow"
                  disabled={!ideaName.trim()}
                  onClick={async () => {
                    await circle.savePlace({ name: ideaName.trim(), lat: idea.lat, lon: idea.lon, r: 150, icon: idea.kind === 'home' ? 'home' : 'pin' });
                    await circle.load();
                    setSkip((n) => n + 1);
                  }}
                >
                  <Icon name="plus" /> {t('suggestAdd')}
                </Button>
                <Button
                  variant="secondary"
                  onClick={() => {
                    dismissSuggestion(idea);
                    setSkip((n) => n + 1);
                  }}
                >
                  {t('suggestNotNow')}
                </Button>
              </div>
            </div>
          </Card>
        )}
        {me.role !== 'viewer' && (
          <Card tone="teal">
            <div className="stack">
              <span style={{ fontWeight: 600 }}>{paused ? t('mePausedTitle') : t('mePauseTitle')}</span>
              <div className="wrap">
                {paused ? (
                  <Chip selected onClick={() => circle.setPause(0)}>
                    {t('resume')}
                  </Chip>
                ) : (
                  <>
                    <Chip onClick={() => circle.setPause(pauseUntil('1h'))}>{t('pause1h')}</Chip>
                    <Chip onClick={() => circle.setPause(pauseUntil('tonight'))}>{t('pauseTonight')}</Chip>
                    <Chip onClick={() => circle.setPause(pauseUntil('forever'))}>{t('pauseForever')}</Chip>
                  </>
                )}
              </div>
            </div>
          </Card>
        )}
        <section className="stack" aria-labelledby="who-sees">
          <span id="who-sees" className="label">
            {t('whoSeesMe')}
          </span>
          <div className="row wrap">
            {others.map((p) => (
              <span key={p.id} className="row" style={{ gap: 6 }}>
                <Avatar name={p.profile.name} color={p.profile.color} emoji={p.profile.emoji} size={28} ring={false} />
                <span className="small">{p.profile.name}</span>
              </span>
            ))}
          </div>
          <p className="small">{t('whoSeesMeList')}</p>
          <p className="small">{looked.length ? looked.map((l) => (l.n === 1 ? t('lookedTodayOnce', { name: l.name }) : t('lookedToday', { name: l.name, n: l.n }))).join('. ') + '.' : t('nobodyLooked')}</p>
          <p className="small row" style={{ color: 'var(--teal-dark)', gap: 6 }}>
            <Icon name="lock" size={18} /> {t('serverCantRead')}
          </p>
        </section>
        {!isNative() && <BrowserNotes />}
        {isNative() && me.role !== 'viewer' && <PhoneSharing />}
        {!isNative() && me.role !== 'viewer' && (
          <Card>
            <div className="stack">
              <p className="small muted">{t('locationOff')}</p>
              <label className="row small" style={{ minHeight: 44 }}>
                <input type="checkbox" checked={prefs.shareFromBrowser} onChange={(e) => setPrefs({ ...prefs, shareFromBrowser: e.target.checked })} style={{ width: 22, height: 22, accentColor: 'var(--teal)' }} />
                {t('shareFromBrowser')}
              </label>
            </div>
          </Card>
        )}
      </div>
    </div>
  );
}

/** In a browser: notes about the circle while this tab is in the background. */
function BrowserNotes() {
  const supported = typeof window !== 'undefined' && 'Notification' in window;
  const [perm, setPerm] = useState(() => (supported ? Notification.permission : 'denied'));
  if (!supported || perm === 'granted') return null;
  return (
    <Card>
      <div className="stack">
        <span style={{ fontWeight: 600 }}>{t('browserNotesTitle')}</span>
        <p className="small muted">{perm === 'denied' ? t('browserNotesBlocked') : t('browserNotesBody')}</p>
        {perm !== 'denied' && (
          <Button variant="secondary" onClick={async () => setPerm(await Notification.requestPermission())}>
            {t('browserNotes')}
          </Button>
        )}
      </div>
    </Card>
  );
}

type Perm = Extract<FromNative, { type: 'permission' }>;

/** On the phone: what the app may do, and a calm way to allow more. */
function PhoneSharing() {
  const [perm, setPerm] = useState<Perm | null>(null);
  useEffect(() => onNative((m) => m.type === 'permission' && setPerm(m)), []);
  const ios = nativePlatform() === 'ios';
  if (perm?.location === 'always' && perm.notifications && perm.battery === 'limited') {
    return (
      <Card tone="teal">
        <div className="stack">
          <strong>{t('phoneBatteryTitle')}</strong>
          <p className="small">{ios ? t('phoneRefreshBody') : t('phoneBatteryBody')}</p>
          <Button variant="secondary" onClick={() => toNative({ type: 'batterySettings' })}>{ios ? t('phoneRefresh') : t('phoneBattery')}</Button>
        </div>
      </Card>
    );
  }
  if (perm?.location === 'always' && perm.notifications) {
    return (
      <p className="tiny row" style={{ gap: 6 }}>
        <Icon name="check" size={16} /> {t('phoneSharingOn')}
      </p>
    );
  }
  return (
    <Card tone="teal">
      <div className="stack">
        <strong>{perm?.location === 'foreground' ? t('phoneAlwaysTitle') : t('phoneAllowTitle')}</strong>
        <p className="small">{perm?.location === 'foreground' ? t('phoneAlwaysBody') : t('phoneAllowBody')}</p>
        <Button onClick={() => toNative({ type: 'requestLocation' })}>{t('phoneAllow')}</Button>
      </div>
    </Card>
  );
}
