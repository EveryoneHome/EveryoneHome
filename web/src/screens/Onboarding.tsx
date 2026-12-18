import { useEffect, useMemo, useState } from 'react';
import { b64u, newCircleKey, newDeviceKey, newRecoveryCode, parseInviteURL, random, seal, unwrap, wrap, pairingCode, type DeviceKey } from '../crypto';
import { t, useLang } from '../i18n';
import { Api, ApiError, failureKind } from '../lib/api';
import { colorFor } from '../lib/state';
import { isNative } from '../lib/native';
import { makeRecoveryKey, openRecovered } from '../lib/recovery';
import { newSession, saveSession, type Session } from '../lib/session';
import { Button, Card, Field, Icon, Logo, QR } from '../components/ui';

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className="page">
      <div className="page-inner">
        <div className="brand">
          <Logo size={36} />
          <span>{t('appName')}</span>
        </div>
        {children}
      </div>
    </main>
  );
}

async function selfDevice(key: Uint8Array, circleId: string, epoch: number, dk: DeviceKey) {
  return { platform: 'web', public_key: b64u(dk.publicRaw), wrapped: await wrap(key, b64u(dk.publicRaw), circleId, epoch) };
}

/** Shown on plain http (not localhost): browsers keep encryption and location
 * for secure pages only, so nothing would work. */
export function NeedsHttps() {
  useLang();
  return (
    <Shell>
      <h1>{t('httpsTitle')}</h1>
      <p className="muted">{t('httpsBody')}</p>
      {location.protocol === 'http:' && (
        <a className="btn btn-primary" href={location.href.replace(/^http:/, 'https:')}>
          {t('httpsTry')}
        </a>
      )}
      <p className="small muted">{t('httpsAdmin')}</p>
    </Shell>
  );
}

export function Welcome() {
  useLang();
  // Offer "create" only while the server still has an unused setup code.
  const [setupOpen, setSetupOpen] = useState(false);
  const [demo, setDemo] = useState(false);
  useEffect(() => {
    new Api('').info().then((i) => {
      setSetupOpen(i.setup_open);
      setDemo(!!i.demo_hours);
    }, () => undefined);
  }, []);
  return (
    <Shell>
      <h1>{t('tagline')}</h1>
      <p className="muted">{t('setupIntro')}</p>
      <div className="stack">
        {demo && (
          <a className="btn btn-primary" href="/demo">
            {t('demoJoin')}
          </a>
        )}
        <a className={`btn ${demo ? 'btn-secondary' : 'btn-primary'}`} href="/pair">
          <Icon name="qr" /> {t('pairTitle')}
        </a>
        {setupOpen && (
          <a className="btn btn-secondary" href="/setup">
            {t('setupTitle')}
          </a>
        )}
      </div>
      <p className="small muted">{t('welcomeInvite')}</p>
      <p className="small muted">{t('welcomeLost')}</p>
      <p className="tiny">{t('privacyLine')}</p>
    </Shell>
  );
}

export function Setup({ onDone }: { onDone: (s: Session) => void }) {
  useLang();
  const [code, setCode] = useState(() => decodeURIComponent(location.hash.slice(1)));
  const [circle, setCircle] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [recovery, setRecovery] = useState<{ code: string; session: Session } | null>(null);

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr('');
    try {
      const api = new Api('');
      const key = newCircleKey();
      const circleId = 'c_' + b64u(random(12));
      const dk = await newDeviceKey();
      const profile = { name: name.trim(), color: colorFor(circleId + name), onMap: false };
      const creds = await api.setup({
        setup_code: code.trim(),
        circle_id: circleId,
        name_enc: await seal(key, 1, 'circle', circleId, circle.trim()),
        profile_enc: await seal(key, 1, 'profile', circleId, profile),
        device: await selfDevice(key, circleId, 1, dk),
      });
      const session = await newSession({ server: '', circleId, memberId: creds.member_id, deviceId: creds.device_id, token: creds.token, role: creds.role, keys: { 1: b64u(key) }, epoch: 1 }, dk);
      const rc = newRecoveryCode();
      await new Api('', creds.token).putRecovery(await makeRecoveryKey(rc, key, 1, circleId));
      saveSession(session);
      history.replaceState(null, '', '/');
      setRecovery({ code: rc, session });
    } catch (e) {
      setErr(e instanceof ApiError && e.status === 404 ? t('setupBadCode') : failText(e));
    } finally {
      setBusy(false);
    }
  }

  if (recovery)
    return (
      <Shell>
        <h1>{t('recoveryTitle')}</h1>
        <p className="muted">{t('recoveryIntro')}</p>
        <div className="code-box" data-testid="recovery-code">
          {recovery.code}
        </div>
        <Button big onClick={() => onDone(recovery.session)}>
          {t('recoveryConfirm')}
        </Button>
      </Shell>
    );

  return (
    <Shell>
      <h1>{t('setupTitle')}</h1>
      <p className="muted">{t('setupIntro')}</p>
      <form className="stack-lg" onSubmit={create}>
        <Field label={t('setupCircleName')}>
          <input className="input" required maxLength={60} value={circle} onChange={(e) => setCircle(e.target.value)} placeholder={t('setupCircleNamePlaceholder')} />
        </Field>
        <Field label={t('setupYourName')}>
          <input className="input" required maxLength={40} value={name} onChange={(e) => setName(e.target.value)} autoComplete="given-name" />
        </Field>
        <Field label={t('setupCode')} help={t('setupCodeHelp')}>
          <input className="input mono" required value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" spellCheck={false} />
        </Field>
        {err && <p role="alert" className="banner">{err}</p>}
        <Button big disabled={busy} type="submit">
          {t('setupCreate')}
        </Button>
      </form>
    </Shell>
  );
}

export function Join({ onDone, url = location.href }: { onDone: (s: Session) => void; url?: string }) {
  useLang();
  const invite = useMemo(() => parseInviteURL(url), [url]);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(invite ? '' : t('joinBad'));

  async function join(e: React.FormEvent) {
    e.preventDefault();
    if (!invite) return;
    setBusy(true);
    setErr('');
    try {
      const server = new URL(invite.server).origin === location.origin ? '' : invite.server;
      const api = new Api(server);
      const dk = await newDeviceKey();
      const tmpId = invite.circleId ?? 'pending';
      const creds = await api.join({
        token: invite.token,
        profile_enc: await seal(invite.key, invite.epoch, 'profile', tmpId, { name: name.trim() }),
        device: { platform: 'web', public_key: b64u(dk.publicRaw) },
      });
      const session = await newSession({ server, circleId: creds.circle_id, memberId: creds.member_id, deviceId: creds.device_id, token: creds.token, role: creds.role, keys: { [invite.epoch]: b64u(invite.key) }, epoch: invite.epoch }, dk);
      const authed = new Api(server, creds.token);
      await authed.putProfile(await seal(invite.key, invite.epoch, 'profile', creds.circle_id, { name: name.trim(), color: colorFor(creds.member_id), onMap: false }));
      saveSession(session);
      history.replaceState(null, '', '/');
      onDone(session);
    } catch (e) {
      setErr(e instanceof ApiError && (e.status === 410 || e.status === 404) ? t('joinExpired') : failText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Shell>
      <h1>{invite?.name ? t('joinTitle', { circle: invite.name }) : t('joinTitleNoName')}</h1>
      <p className="muted">{t('joinIntro')}</p>
      {invite && <OpenInApp url={url} />}
      <Card>
        <div className="stack">
          <h2>{t('joinWhatShared')}</h2>
          <ul className="stack small" style={{ margin: 0, paddingLeft: 20 }}>
            <li>{t('joinShared1')}</li>
            <li>{t('joinShared2')}</li>
            <li>{t('joinShared3')}</li>
          </ul>
        </div>
      </Card>
      <Card tone="teal">
        <div className="stack">
          <h2>{t('joinYourRights')}</h2>
          <ul className="stack small" style={{ margin: 0, paddingLeft: 20 }}>
            <li>{t('joinRight1')}</li>
            <li>{t('joinRight2')}</li>
            <li>{t('joinRight3')}</li>
          </ul>
        </div>
      </Card>
      {invite && (
        <form className="stack-lg" onSubmit={join}>
          <Field label={t('joinYourName')}>
            <input className="input" required maxLength={40} value={name} onChange={(e) => setName(e.target.value)} autoComplete="given-name" />
          </Field>
          <Button big disabled={busy} type="submit">
            {t('joinButton')}
          </Button>
        </form>
      )}
      {err && <p role="alert" className="banner">{err}</p>}
      <p className="tiny">{t('privacyLine')}</p>
    </Shell>
  );
}

/** On a phone, offer the app: on Android the link goes straight to the
 * EveryoneHome app (and only to it: the intent names the package); on an
 * iPhone, the app can scan this page's QR code or take the copied link. */
export function OpenInApp({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);
  if (isNative()) return null;
  const ua = navigator.userAgent;
  if (/Android/i.test(ua)) {
    const u = new URL(url);
    const intent = `intent://${u.host}${u.pathname}#Intent;scheme=https;package=app.everyonehome;S.invite=${encodeURIComponent(url)};S.browser_fallback_url=${encodeURIComponent('https://github.com/EveryoneHome/EveryoneHome/releases/latest')};end`;
    return (
      <Card tone="teal">
        <div className="stack">
          <p className="small">{t('openInAppAndroid')}</p>
          <a className="btn btn-primary" href={intent}>
            {t('openInApp')}
          </a>
        </div>
      </Card>
    );
  }
  if (/iPhone|iPad/i.test(ua)) {
    return (
      <Card tone="teal">
        <div className="stack">
          <p className="small">{t('openInAppIos')}</p>
          <Button
            variant="secondary"
            onClick={async () => {
              await navigator.clipboard?.writeText(url).catch(() => undefined);
              setCopied(true);
            }}
          >
            {copied ? t('linkCopied') : t('copyInviteLink')}
          </Button>
        </div>
      </Card>
    );
  }
  return null;
}

export function Pair({ onDone }: { onDone: (s: Session) => void }) {
  useLang();
  const [state, setState] = useState<{ code: string; expired: boolean } | null>(null);
  const [round, setRound] = useState(0);
  useEffect(() => {
    let stop = false;
    (async () => {
      const api = new Api('');
      const dk = await newDeviceKey();
      const pub = b64u(dk.publicRaw);
      const p = await api.createPairing(pub, 'web');
      setState({ code: pairingCode(p.id, pub), expired: false });
      while (!stop) {
        await new Promise((r) => setTimeout(r, 2000));
        if (Date.now() / 1000 > p.expires_at) {
          setState((s) => s && { ...s, expired: true });
          return;
        }
        try {
          const res = await api.collectPairing(p.id, p.secret);
          if ('token' in res) {
            const key = await unwrap(dk, res.wrapped, res.circle_id, res.epoch);
            const session = await newSession({ server: '', circleId: res.circle_id, memberId: res.member_id, deviceId: res.device_id, token: res.token, role: res.role, keys: { [res.epoch]: b64u(key) }, epoch: res.epoch }, dk);
            saveSession(session);
            history.replaceState(null, '', '/');
            onDone(session);
            return;
          }
        } catch {
          /* keep waiting */
        }
      }
    })().catch(() => setState({ code: '', expired: true }));
    return () => {
      stop = true;
    };
  }, [round, onDone]);
  return (
    <Shell>
      <h1>{t('pairTitle')}</h1>
      <p className="muted">{t('pairIntro')}</p>
      {state?.code && !state.expired && <QR text={state.code} size={260} label={t('pairTitle')} />}
      {state?.code && !state.expired && (
        <p className="tiny center" data-testid="pairing-code" style={{ wordBreak: 'break-all' }}>
          {state.code}
        </p>
      )}
      <p className="center muted" aria-live="polite">
        {state?.expired ? t('pairExpired') : t('pairWaiting')}
      </p>
      {state?.expired && <Button onClick={() => setRound((r) => r + 1)}>{t('pairNew')}</Button>}
      <p className="tiny">{t('pairOr')}</p>
    </Shell>
  );
}

/** /recover#t=…&c=…: every phone is lost; the server owner made this link
 * with `everyonehome admin recovery-link`, and the recovery code opens it. */
export function Recover({ onDone, url = location.href }: { onDone: (s: Session) => void; url?: string }) {
  useLang();
  const link = useMemo(() => {
    const h = new URLSearchParams(new URL(url).hash.slice(1));
    const token = h.get('t');
    return token ? { token, circleId: h.get('c') ?? '' } : null;
  }, [url]);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(link ? '' : t('joinBad'));

  async function recover(e: React.FormEvent) {
    e.preventDefault();
    if (!link) return;
    setBusy(true);
    setErr('');
    try {
      const api = new Api('');
      const m = await api.recover(link.token);
      let keys: Record<number, Uint8Array>;
      let proof: string | undefined;
      try {
        ({ keys, proof } = await openRecovered(code, m, m.circle_id));
      } catch {
        setErr(t('recoverBadCode'));
        return;
      }
      const epoch = Math.max(...Object.keys(keys).map(Number));
      const key = keys[epoch];
      const dk = await newDeviceKey();
      const creds = await api.join({
        token: link.token,
        recovery_proof: proof,
        profile_enc: await seal(key, epoch, 'profile', m.circle_id, { name: name.trim() }),
        device: await selfDevice(key, m.circle_id, epoch, dk),
      });
      const all = Object.fromEntries(Object.entries(keys).map(([e, k]) => [e, b64u(k)]));
      const session = await newSession({ server: '', circleId: creds.circle_id, memberId: creds.member_id, deviceId: creds.device_id, token: creds.token, role: creds.role, keys: all, epoch }, dk);
      await new Api('', creds.token).putProfile(await seal(key, epoch, 'profile', creds.circle_id, { name: name.trim(), color: colorFor(creds.member_id), onMap: false }));
      saveSession(session);
      history.replaceState(null, '', '/');
      onDone(session);
    } catch (e) {
      setErr(e instanceof ApiError && (e.status === 404 || e.status === 410) ? t('joinExpired') : e instanceof ApiError && e.status === 409 ? t('recoverNoKey') : e instanceof ApiError && e.status === 403 ? t('recoverBadCode') : failText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Shell>
      <h1>{t('recoverTitle')}</h1>
      <p className="muted">{t('recoverIntro')}</p>
      {link && (
        <form className="stack-lg" onSubmit={recover}>
          <Field label={t('recoverCode')}>
            <input className="input" required value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" autoCapitalize="characters" spellCheck={false} placeholder="XXXX-XXXX-XXXX-XXXX-XXXX" />
          </Field>
          <Field label={t('joinYourName')}>
            <input className="input" required maxLength={40} value={name} onChange={(e) => setName(e.target.value)} autoComplete="given-name" />
          </Field>
          <Button big disabled={busy} type="submit">
            {t('recoverButton')}
          </Button>
        </form>
      )}
      {err && <p role="alert" className="banner">{err}</p>}
      <p className="tiny">{t('privacyLine')}</p>
    </Shell>
  );
}

/** A failed request in words: busy, offline, or the generic message. */
function failText(e: unknown): string {
  const k = failureKind(e);
  return k === 'busy' ? t('errorBusy') : k === 'offline' ? t('errorOffline') : t('errorGeneric');
}
