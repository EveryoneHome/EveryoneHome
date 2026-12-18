import { useEffect, useState } from 'react';
import { newRecoveryCode, open as openSealed, openRecovery, safetyCode, seal, sealRecovery } from '../crypto';
import { ago, languages, t, useLang, type Lang } from '../i18n';
import type { ServerHealth } from '../lib/api';
import { Avatar, Button, Card, Chip, Field, FieldGroup, Icon, QR } from '../components/ui';
import { clearSession, keyringOf, type Prefs } from '../lib/session';
import { isNative, toNative } from '../lib/native';
import { forgetDiary } from '../lib/suggest';
import { palette, type Circle, type CircleView, type Place, type Profile } from '../lib/state';
import { confirmDialog, Panel } from './Panel';

/** Small, warm pictures to use instead of an initial. */
const pictures = ['🌻', '🐻', '🦊', '🐢', '🐝', '🐧', '🌙', '⭐', '🍀', '🌊', '🎈'];

function SafetyCode({ circle }: { circle: Circle }) {
  const [code, setCode] = useState('');
  const s = circle.session;
  useEffect(() => {
    const kr = keyringOf(s);
    void safetyCode(kr.current(), kr.epoch, s.circleId).then(setCode);
  }, [s]);
  return (
    <div className="stack" style={{ gap: 6 }}>
      <strong>{t('safetyTitle')}</strong>
      <div className="code-box" data-testid="safety-code">{code}</div>
      <p className="tiny">{t('safetyHelp')}</p>
    </div>
  );
}

export function SettingsScreen({ circle, view, prefs, setPrefs, setLang, onClose, onSignedOut }: { circle: Circle; view: CircleView; prefs: Prefs; setPrefs: (p: Prefs) => void; setLang: (l: Lang) => void; onClose: () => void; onSignedOut: () => void }) {
  const lang = useLang();
  const me = view.me!;
  const admin = me.role === 'admin';
  const [profile, setProfile] = useState<Profile>(me.profile);
  const [diaryGone, setDiaryGone] = useState(false);
  const [circleName, setCircleName] = useState(view.circleName);
  const [recovery, setRecovery] = useState('');
  const [backupCode, setBackupCode] = useState('');
  const [msg, setMsg] = useState('');
  useEffect(() => setProfile(me.profile), [me.profile]);

  const setSimple = async (simple: boolean) => {
    setPrefs({ ...prefs, simple });
    await circle.saveProfile({ ...profile, simple });
    // Show the simple screen right away instead of leaving Settings on top.
    if (simple) onClose();
  };

  async function exportBackup() {
    const kr = keyringOf(circle.session);
    const s = circle.session;
    const body = { circleName: view.circleName, people: view.people.map((p) => ({ name: p.profile.name, color: p.profile.color, role: p.role })), places: view.places.map(({ name, lat, lon, r, icon }) => ({ name, lat, lon, r, icon })) };
    const file = { format: 'everyonehome-backup', version: 1, circle_id: s.circleId, created_at: Math.floor(Date.now() / 1000), key: await sealRecovery(backupCode, kr.current(), kr.epoch, s.circleId), data: await seal(kr.current(), kr.epoch, 'export', s.circleId, body) };
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(file, null, 2)], { type: 'application/json' }));
    a.download = `everyonehome-${new Date().toISOString().slice(0, 10)}.ehbackup`;
    a.click();
  }

  async function importBackup(f: File) {
    try {
      const file = JSON.parse(await f.text());
      const { key } = await openRecovery(backupCode, file.key, file.circle_id);
      const body = await openSealed<{ places: Omit<Place, 'id'>[] }>(key, 'export', file.circle_id, file.data);
      const existing = new Set(view.places.map((p) => p.name));
      for (const p of body.places) if (!existing.has(p.name)) await circle.savePlace(p);
      setMsg(t('done'));
    } catch {
      setMsg(t('errorGeneric'));
    }
  }

  return (
    <Panel title={t('settings')} onClose={onClose}>
      <section className="stack">
        <h2>{t('yourProfile')}</h2>
        <div className="row">
          <Avatar name={profile.name} color={profile.color} emoji={profile.emoji} size={52} />
          <input className="input grow" aria-label={t('setupYourName')} value={profile.name} maxLength={40} onChange={(e) => setProfile({ ...profile, name: e.target.value })} />
        </div>
        <FieldGroup label={t('yourPicture')}>
          <div className="wrap">
            {['', ...pictures].map((e) => (
              <button key={e || 'letter'} className="chip" aria-label={e || t('pictureLetter')} aria-pressed={(profile.emoji ?? '') === e} onClick={() => setProfile({ ...profile, emoji: e || undefined })} style={{ width: 44, fontSize: 20, background: profile.color, color: 'var(--ink)', borderColor: (profile.emoji ?? '') === e ? 'var(--ink)' : 'transparent', borderWidth: 2 }}>
                {e || (profile.name.trim()[0] ?? '?').toUpperCase()}
              </button>
            ))}
          </div>
        </FieldGroup>
        <FieldGroup label={t('yourColor')}>
          <div className="wrap">
            {palette.map((c, i) => (
              <button key={c} className="chip" aria-label={t('colorNames').split('|')[i] ?? c} aria-pressed={profile.color === c} onClick={() => setProfile({ ...profile, color: c })} style={{ background: c, width: 44, borderColor: profile.color === c ? 'var(--ink)' : 'transparent', borderWidth: 2 }} />
            ))}
          </div>
        </FieldGroup>
        <Field label={t('yourPhone')}>
          <input className="input" type="tel" value={profile.phone ?? ''} onChange={(e) => setProfile({ ...profile, phone: e.target.value })} autoComplete="tel" />
        </Field>
        <Button variant="secondary" onClick={() => circle.saveProfile({ ...profile, name: profile.name.trim() || me.profile.name })}>
          {t('save')}
        </Button>
      </section>

      <section className="stack">
        <Field label={t('language')}>
          <select className="input" value={lang} onChange={(e) => setLang(e.target.value as Lang)}>
            {Object.entries(languages).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </Field>
        <label className="row" style={{ minHeight: 44 }}>
          <input type="checkbox" checked={prefs.simple} onChange={(e) => setSimple(e.target.checked)} style={{ width: 24, height: 24, accentColor: 'var(--teal)' }} />
          <span className="grow">
            <strong>{t('simpleMode')}</strong>
            <span className="tiny" style={{ display: 'block' }}>
              {t('simpleModeHelp')}
            </span>
          </span>
        </label>
        <label className="row" style={{ minHeight: 44 }}>
          <input type="checkbox" checked={prefs.calm} onChange={(e) => setPrefs({ ...prefs, calm: e.target.checked })} style={{ width: 24, height: 24, accentColor: 'var(--teal)' }} />
          <span className="grow">
            <strong>{t('calmNotes')}</strong>
            <span className="tiny" style={{ display: 'block' }}>
              {t('calmNotesHelp')}
            </span>
          </span>
        </label>
        <FieldGroup label={t('summaryLabel')}>
          <div className="wrap">
            {(['', '19:00', '21:00', '22:00'] as const).map((h) => (
              <Chip key={h || 'off'} selected={prefs.summaryAt === h} onClick={() => setPrefs({ ...prefs, summaryAt: h })}>
                {h || t('summaryOff')}
              </Chip>
            ))}
          </div>
          <span className="tiny">{t('summaryHelp')}</span>
        </FieldGroup>
        <div className="row">
          <span className="tiny grow">{t('diaryHelp')}</span>
          <Button
            variant="quiet"
            onClick={() => {
              forgetDiary();
              setDiaryGone(true);
            }}
            disabled={diaryGone}
          >
            {diaryGone ? t('diaryForgotten') : t('diaryForget')}
          </Button>
        </div>
        <FieldGroup label={t('mapStyle')}>
          <div className="wrap">
            {(['auto', 'light', 'dark'] as const).map((m) => (
              <Chip key={m} selected={prefs.map === m} onClick={() => setPrefs({ ...prefs, map: m })}>
                {m === 'auto' ? t('mapAuto') : m === 'light' ? t('mapLight') : t('mapDark')}
              </Chip>
            ))}
          </div>
        </FieldGroup>
      </section>

      {admin && (
        <section className="stack">
          <h2>{t('setupCircleName')}</h2>
          <div className="row">
            <input className="input grow" value={circleName} maxLength={60} onChange={(e) => setCircleName(e.target.value)} aria-label={t('setupCircleName')} />
            <Button variant="secondary" onClick={() => circle.renameCircle(circleName.trim())}>
              {t('save')}
            </Button>
          </div>
          <FieldGroup label={t('history')} help={t('historyHelp')}>
            <div className="wrap">
              {[0, 1, 7, 30].map((d) => (
                <Chip key={d} selected={view.historyDays === d} onClick={() => circle.api.patchCircle({ history_days: d })}>
                  {d === 0 ? t('historyOff') : t('historyDays', { n: d })}
                </Chip>
              ))}
            </div>
          </FieldGroup>
          <TelegramSettings circle={circle} />
          <ServerSettings circle={circle} />
        </section>
      )}

      <section className="stack">
        <h2>{t('devices')}</h2>
        <ul className="list">
          {view.devices
            .filter((d) => d.memberId === me.id)
            .map((d) => (
              <li key={d.id} className="list-row">
                <Icon name={d.platform === 'web' ? 'map' : d.platform === 'cli' ? 'chat' : 'phone'} />
                <span className="grow">
                  {d.platform}
                  {d.id === circle.session.deviceId ? ` (${t('thisDevice')})` : ''}
                </span>
                {d.id !== circle.session.deviceId && (
                  <Button variant="ghost" onClick={() => circle.api.removeDevice(d.id).then(() => circle.load())}>
                    <Icon name="trash" label={t('delete')} />
                  </Button>
                )}
              </li>
            ))}
        </ul>
        <p className="tiny">
          {t('addDevice')}: <a href="/pair">{location.host}/pair</a>
        </p>
      </section>

      <section className="stack">
        <h2>{t('exportTitle')}</h2>
        <p className="small muted">{t('exportHelp')}</p>
        <input className="input mono" placeholder="XXXX-XXXX-XXXX-XXXX-XXXX" value={backupCode} onChange={(e) => setBackupCode(e.target.value)} aria-label={t('recoveryTitle')} />
        <div className="row wrap">
          <Button variant="secondary" disabled={backupCode.replace(/[^0-9A-Za-z]/g, '').length < 20} onClick={exportBackup}>
            <Icon name="download" /> {t('exportButton')}
          </Button>
          <label className="btn btn-ghost">
            {t('importButton')}
            <input type="file" accept=".ehbackup,application/json" className="sr-only" onChange={(e) => e.target.files?.[0] && importBackup(e.target.files[0])} />
          </label>
        </div>
        {admin && (
          <>
            <Button
              variant="ghost"
              onClick={async () => {
                const code = newRecoveryCode();
                await circle.newRecoveryCode(code);
                setRecovery(code);
              }}
            >
              {t('newRecovery')}
            </Button>
            {recovery && (
              <Card tone="teal">
                <div className="stack">
                  <strong>{t('recoveryTitle')}</strong>
                  <div className="code-box">{recovery}</div>
                  <p className="tiny">{t('recoveryIntro')}</p>
                </div>
              </Card>
            )}
          </>
        )}
        {msg && <p role="status">{msg}</p>}
      </section>

      <section className="stack">
        <h2>{t('privacy')}</h2>
        <p className="small">{t('privacyLine')}</p>
        <SafetyCode circle={circle} />
        <a href="https://github.com/EveryoneHome/EveryoneHome/blob/main/docs/threat-model.md" target="_blank" rel="noreferrer">
          {t('privacy')}
        </a>
      </section>

      <section className="stack">
        <Button
          variant="danger"
          onClick={async () => {
            if (!confirmDialog(t('leaveConfirm', { circle: view.circleName }))) return;
            await circle.api.leave();
            signOut(onSignedOut);
          }}
        >
          {t('leave')}
        </Button>
        {admin && (
          <Button
            variant="danger"
            onClick={async () => {
              if (!confirmDialog(t('deleteCircleConfirm', { circle: view.circleName }))) return;
              await circle.api.deleteCircle();
              signOut(onSignedOut);
            }}
          >
            {t('deleteCircle')}
          </Button>
        )}
      </section>
    </Panel>
  );
}

function signOut(done: () => void) {
  clearSession();
  if (isNative()) toNative({ type: 'signout' });
  done();
}

function size(n: number) {
  return n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} kB`;
}

/** Settings → Server: is the server well? Version, space, backups. */
function ServerSettings({ circle }: { circle: Circle }) {
  const [h, setH] = useState<ServerHealth | null>(null);
  useLang();
  useEffect(() => {
    circle.api.server().then(setH, () => setH(null));
  }, [circle]);
  if (!h) return null;
  const backupOld = !h.last_backup || Date.now() / 1000 - h.last_backup > 2 * 86400;
  const lowDisk = h.disk_free !== undefined && h.disk_free > 0 && h.disk_free < 500e6;
  const rows: [string, string, boolean][] = [
    [t('serverVersion'), h.update && h.latest ? t('serverUpdate', { v: h.version, latest: h.latest }) : h.version, h.update],
    [t('serverBackups'), h.last_backup ? t('serverLastBackup', { when: ago(h.last_backup), n: h.backups }) : t('serverNoBackup'), backupOld],
    [t('serverSpace'), h.disk_free ? t('serverSpaceFree', { db: size(h.db_bytes), free: size(h.disk_free) }) : size(h.db_bytes), lowDisk],
    [t('serverMap'), h.map_local ? (h.fonts_local ? t('serverMapLocal') : t('serverMapLocalFonts')) : t('serverMapOsm'), false],
  ];
  return (
    <Card>
      <div className="stack">
        <h3 className="row" style={{ gap: 8 }}>
          <Icon name={rows.some((r) => r[2]) ? 'battery' : 'check'} /> {t('serverTitle')}
        </h3>
        <dl className="server-health">
          {rows.map(([k, v, warn]) => (
            <div key={k} className={warn ? 'warn' : undefined}>
              <dt className="tiny">{k}</dt>
              <dd className="small">{v}</dd>
            </div>
          ))}
        </dl>
        <p className="tiny">{t('serverHelp')}</p>
      </div>
    </Card>
  );
}

function TelegramSettings({ circle }: { circle: Circle }) {
  const [st, setSt] = useState<{ configured: boolean; linked: boolean; bot_username?: string; link?: string } | null>(null);
  const [token, setToken] = useState('');
  const [err, setErr] = useState('');
  const lang = useLang();
  useEffect(() => {
    let stop = false;
    const poll = async () => {
      try {
        const s = await circle.api.telegram();
        if (!stop) setSt(s);
        if (!stop && s.configured && !s.linked) setTimeout(poll, 3000);
      } catch {
        /* not available */
      }
    };
    void poll();
    return () => {
      stop = true;
    };
  }, [circle, token]);
  return (
    <Card>
      <div className="stack">
        <h3 className="row" style={{ gap: 8 }}>
          <Icon name="telegram" /> {t('telegram')}
        </h3>
        <p className="tiny">{t('telegramHelp')}</p>
        {st?.linked ? (
          <>
            <p className="small">{t('telegramLinked')}</p>
            <fieldset className="stack" style={{ border: 0, padding: 0, margin: 0 }}>
              <legend className="small">{t('telegramWhat')}</legend>
              <div className="row wrap">
                {(['alert', 'sos'] as const).map((k) => {
                  const on = circle.view.telegramKinds.includes(k);
                  return (
                    <Chip
                      key={k}
                      selected={on}
                      aria-pressed={on}
                      onClick={() => {
                        const next = on ? circle.view.telegramKinds.filter((x) => x !== k) : [...circle.view.telegramKinds, k];
                        void circle.api.patchCircle({ telegram_kinds: next }).then(() => circle.load());
                      }}
                    >
                      {k === 'sos' ? t('telegramKindSos') : t('telegramKindAlert')}
                    </Chip>
                  );
                })}
              </div>
            </fieldset>
            <div className="row wrap">
              <Button variant="secondary" onClick={() => circle.api.testTelegram()}>
                {t('telegramTest')}
              </Button>
              <Button variant="danger" onClick={() => circle.api.unlinkTelegram().then(() => setSt({ configured: false, linked: false }))}>
                {t('telegramUnlink')}
              </Button>
            </div>
          </>
        ) : st?.configured && st.link ? (
          <>
            <a className="btn btn-primary" href={st.link} target="_blank" rel="noreferrer">
              {t('telegramLink')}
            </a>
            <QR text={st.link} size={180} label={t('telegramLink')} />
            <p className="tiny" aria-live="polite">
              {t('telegramWaiting')}
            </p>
          </>
        ) : (
          <form
            className="stack"
            onSubmit={async (e) => {
              e.preventDefault();
              setErr('');
              try {
                setSt(await circle.api.setTelegram(token.trim(), lang));
                setToken('');
              } catch {
                setErr(t('errorGeneric'));
              }
            }}
          >
            <Field label={t('telegramToken')}>
              <input className="input mono small" value={token} onChange={(e) => setToken(e.target.value)} autoComplete="off" spellCheck={false} />
            </Field>
            <Button variant="secondary" type="submit" disabled={!token.includes(':')}>
              {t('continue')}
            </Button>
            {err && <p role="alert">{err}</p>}
          </form>
        )}
      </div>
    </Card>
  );
}
