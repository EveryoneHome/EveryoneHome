import { useEffect, useRef, useState } from 'react';
import { inviteURL, parsePairingCode, unb64u, wrap } from '../crypto';
import { t } from '../i18n';
import { Avatar, Button, Card, Chip, Field, FieldGroup, Icon, QR } from '../components/ui';
import { isNative, scanWithNative } from '../lib/native';
import { keyringOf } from '../lib/session';
import type { Circle, CircleView } from '../lib/state';
import type { Overlay } from './Main';
import { confirmDialog, Panel } from './Panel';

const roleLabel = (r: string) => (r === 'admin' ? t('roleAdmin') : r === 'viewer' ? t('roleViewer') : t('roleMember'));

export function CircleTab({ circle, view, open }: { circle: Circle; view: CircleView; open: (o: Overlay) => void }) {
  const admin = view.me?.role === 'admin';
  const [menu, setMenu] = useState<string | null>(null);
  return (
    <div className="scroll">
      <div className="scroll-inner">
        <div className="section-title">
          <h1 style={{ fontSize: 26 }}>{view.circleName}</h1>
          <button className="icon-btn" aria-label={t('settings')} onClick={() => open('settings')}>
            <Icon name="settings" />
          </button>
        </div>
        <ul className="list" aria-label={t('circleMembers')}>
          {view.people.map((p) => (
            <li key={p.id}>
              <div className="list-row">
                <Avatar name={p.profile.name} color={p.profile.color} emoji={p.profile.emoji} paused={circle.isPaused(p)} />
                <div className="grow">
                  <div className="person-name">
                    {p.profile.name}
                    {p.me ? ` (${t('you')})` : ''}
                  </div>
                  <div className="tiny">{roleLabel(p.role)}</div>
                </div>
                {admin && !p.me && (
                  <Button variant="ghost" aria-expanded={menu === p.id} onClick={() => setMenu(menu === p.id ? null : p.id)}>
                    ···<span className="sr-only">{p.profile.name}</span>
                  </Button>
                )}
              </div>
              {menu === p.id && (
                <div className="wrap" style={{ paddingBottom: 12 }}>
                  {p.role !== 'admin' && <Chip onClick={() => circle.api.setRole(p.id, 'admin').then(() => setMenu(null))}>{t('makeAdmin')}</Chip>}
                  {p.role !== 'member' && <Chip onClick={() => circle.api.setRole(p.id, 'member').then(() => setMenu(null))}>{t('makeMember')}</Chip>}
                  {p.role !== 'viewer' && <Chip onClick={() => circle.api.setRole(p.id, 'viewer').then(() => setMenu(null))}>{t('makeViewer')}</Chip>}
                  <Button
                    variant="danger"
                    onClick={async () => {
                      if (!confirmDialog(t('removeConfirm', { name: p.profile.name }))) return;
                      await circle.api.removeMember(p.id);
                      await circle.rotate().catch(() => undefined);
                      setMenu(null);
                    }}
                  >
                    {t('remove')}
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
        {admin && <GettingStarted circle={circle} view={view} open={open} />}
        {admin && (
          <Button big onClick={() => open('invite')}>
            <Icon name="qr" /> {t('inviteQr')}
          </Button>
        )}
        <Button variant="secondary" onClick={() => open('scan')}>
          <Icon name="scan" /> {t('scanCode')}
        </Button>
        <Card>
          <button className="list-row" style={{ width: '100%', border: 0, background: 'transparent', textAlign: 'left', padding: 0 }} onClick={() => open('places')}>
            <Icon name="pin" />
            <span className="grow">
              <span className="person-name" style={{ display: 'block' }}>
                {t('places')}
              </span>
              <span className="tiny">{view.places.map((p) => p.name).join(', ') || t('noPlaces')}</span>
            </span>
            <Icon name="next" />
          </button>
        </Card>
        <p className="tiny row" style={{ gap: 6 }}>
          <Icon name="lock" size={16} /> {t('privacyLine')}
        </p>
      </div>
    </div>
  );
}

/** A short list for whoever just made the circle; it goes away when done or hidden. */
function GettingStarted({ circle, view, open }: { circle: Circle; view: CircleView; open: (o: Overlay) => void }) {
  const key = `eh.started.${circle.session.circleId}`;
  const [hidden, setHidden] = useState(() => localStorage.getItem(key) === '1');
  const steps: { done: boolean; label: string; go: Overlay }[] = [
    { done: view.people.length > 1, label: t('startInvite'), go: 'invite' },
    { done: view.places.length > 0, label: t('startPlaces'), go: 'places' },
    { done: view.telegram, label: t('startTelegram'), go: 'settings' },
  ];
  if (hidden || steps.every((s) => s.done)) return null;
  return (
    <Card tone="teal">
      <div className="stack" style={{ gap: 8 }}>
        <div className="section-title">
          <strong>{t('startTitle')}</strong>
          <Button
            variant="ghost"
            onClick={() => {
              localStorage.setItem(key, '1');
              setHidden(true);
            }}
          >
            {t('startHide')}
          </Button>
        </div>
        <ol className="start-steps">
          {steps.map((s) => (
            <li key={s.go} className={s.done ? 'done' : undefined}>
              <button className="list-row start-step" disabled={s.done} onClick={() => open(s.go)}>
                <span className="start-mark" aria-hidden="true">{s.done ? <Icon name="check" size={16} /> : null}</span>
                <span className="grow">{s.label}</span>
                {!s.done && <Icon name="next" size={18} />}
              </button>
            </li>
          ))}
        </ol>
      </div>
    </Card>
  );
}

export function InviteSheet({ circle, view, onClose }: { circle: Circle; view: CircleView; onClose: () => void }) {
  const [role, setRole] = useState<'member' | 'viewer' | 'admin'>('member');
  const [url, setUrl] = useState('');
  const [copied, setCopied] = useState(false);
  const [showLink, setShowLink] = useState(false);
  useEffect(() => {
    let live = true;
    (async () => {
      const inv = await circle.api.invite(role);
      const kr = keyringOf(circle.session);
      const server = circle.session.server || location.origin;
      if (live) setUrl(inviteURL({ server, token: inv.token, epoch: kr.epoch, key: kr.current(), name: view.circleName, circleId: circle.session.circleId }));
    })();
    return () => {
      live = false;
    };
  }, [role, circle, view.circleName]);
  return (
    <Panel title={t('inviteQr')} onClose={onClose}>
      <FieldGroup label={t('inviteRole')}>
        <div className="wrap">
          {(['member', 'viewer', 'admin'] as const).map((r) => (
            <Chip key={r} selected={role === r} onClick={() => setRole(r)}>
              {roleLabel(r)}
            </Chip>
          ))}
        </div>
      </FieldGroup>
      {role === 'viewer' && <p className="tiny">{t('roleViewerHelp')}</p>}
      {url && <QR text={url} size={260} label={t('inviteQr')} />}
      <p className="small muted center">{t('inviteHint')}</p>
      {!showLink ? (
        <Button variant="ghost" onClick={() => setShowLink(true)}>
          {t('inviteCopyLink')}
        </Button>
      ) : (
        <Card tone="teal">
          <div className="stack">
            <p className="small">{t('inviteCopyWarn')}</p>
            <input className="input mono small" readOnly value={url} aria-label={t('inviteCopyLink')} data-testid="invite-url" onFocus={(e) => e.target.select()} />
            <Button
              variant="secondary"
              onClick={async () => {
                await navigator.clipboard?.writeText(url);
                setCopied(true);
              }}
            >
              {copied ? t('copied') : t('copy')}
            </Button>
          </div>
        </Card>
      )}
    </Panel>
  );
}

/** Scan another device's pairing code and give it the circle key. */
export function ScanSheet({ circle, onClose }: { circle: Circle; onClose: () => void }) {
  const [text, setText] = useState('');
  const [found, setFound] = useState<{ id: string; publicKey: string; platform: string } | null>(null);
  const [msg, setMsg] = useState('');
  const video = useRef<HTMLVideoElement>(null);
  const [camera, setCamera] = useState<'on' | 'off' | 'none'>('off');

  async function handle(code: string) {
    const p = parsePairingCode(code.trim());
    if (!p) return;
    try {
      const k = await circle.api.pairingKey(p.id);
      if (k.public_key !== p.publicKey) {
        setMsg(t('scanMismatch'));
        return;
      }
      setFound({ ...p, platform: k.platform });
    } catch {
      setMsg(t('pairExpired'));
    }
  }

  useEffect(() => {
    if (isNative()) {
      void scanWithNative().then((s) => {
        if (s) void handle(s);
      });
      return;
    }
    const BD = (window as unknown as { BarcodeDetector?: new (o: { formats: string[] }) => { detect(v: HTMLVideoElement): Promise<{ rawValue: string }[]> } }).BarcodeDetector;
    if (!BD || !navigator.mediaDevices) {
      setCamera('none');
      return;
    }
    let stream: MediaStream | null = null;
    let stop = false;
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
        if (!video.current) return;
        video.current.srcObject = stream;
        await video.current.play();
        setCamera('on');
        const det = new BD({ formats: ['qr_code'] });
        while (!stop) {
          const r = await det.detect(video.current).catch(() => []);
          if (r[0]) {
            await handle(r[0].rawValue);
            break;
          }
          await new Promise((res) => setTimeout(res, 300));
        }
      } catch {
        setCamera('none');
      }
    })();
    return () => {
      stop = true;
      stream?.getTracks().forEach((tr) => tr.stop());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function approve() {
    if (!found) return;
    const kr = keyringOf(circle.session);
    const wrapped = await wrap(kr.current(), found.publicKey, circle.session.circleId, kr.epoch);
    await circle.api.approvePairing(found.id, { public_key: found.publicKey, epoch: kr.epoch, wrapped });
    setFound(null);
    setMsg(t('scanApproved'));
    unb64u(found.publicKey);
  }

  return (
    <Panel title={t('scanTitle')} onClose={onClose}>
      {!found && (
        <>
          <p className="muted">{t('scanIntro')}</p>
          {!isNative() && camera !== 'none' && <video ref={video} className="scanner" muted playsInline aria-hidden="true" />}
          {camera === 'none' && <p className="small">{t('scanNoCamera')}</p>}
          <Field label={t('scanPaste')}>
            <input className="input mono small" value={text} onChange={(e) => setText(e.target.value)} onBlur={() => handle(text)} data-testid="scan-paste" />
          </Field>
          <Button variant="secondary" onClick={() => handle(text)}>
            {t('continue')}
          </Button>
        </>
      )}
      {found && (
        <Card tone="teal">
          <div className="stack">
            <h2>{t('scanApprove', { platform: found.platform === 'web' ? 'Browser' : found.platform === 'cli' ? 'MCP' : found.platform })}</h2>
            <p className="small">{t('scanApproveBody')}</p>
            <Button onClick={approve}>{t('continue')}</Button>
          </div>
        </Card>
      )}
      {msg && <p role="status">{msg}</p>}
    </Panel>
  );
}
