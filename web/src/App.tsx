import { useCallback, useEffect, useState } from 'react';
import { t, useLang } from './i18n';
import { Api } from './lib/api';
import { loadSession, type Session } from './lib/session';
import { Circle, setCircle } from './lib/state';
import type { TileInfo } from './map/style';
import { Main } from './screens/Main';
import { Join, NeedsHttps, Pair, Recover, Setup, Welcome } from './screens/Onboarding';

export function App() {
  useLang();
  const [path, setPath] = useState(() => location.pathname.replace(/\/+$/, '') || '/');
  const [session, setSession] = useState<Session | null>(() => loadSession());
  const [circle, setC] = useState<Circle | null>(null);
  const [info, setInfo] = useState<TileInfo>({ pmtiles: false });

  useEffect(() => {
    new Api('').info().then((i) => setInfo({ pmtiles: i.pmtiles, tiles_url: i.tiles_url, demoHours: i.demo_hours, geocoder: i.geocoder }), () => undefined);
  }, []);

  useEffect(() => {
    if (!session) {
      setCircle(null);
      setC(null);
      return;
    }
    const c = new Circle(session);
    setCircle(c);
    setC(c);
    void c.start();
    return () => c.stop();
  }, [session]);

  const done = useCallback((s: Session) => {
    history.replaceState(null, '', '/');
    setPath('/');
    setSession(s);
  }, []);
  const signedOut = useCallback(() => {
    localStorage.removeItem('eh.session');
    history.replaceState(null, '', '/');
    setPath('/');
    setSession(null);
  }, []);

  if (!window.isSecureContext || !crypto.subtle) return <NeedsHttps />;
  if (path === '/join' && location.hash) return <Join onDone={done} />;
  if (path === '/setup') return <Setup onDone={done} />;
  if (path === '/recover' && location.hash) return <Recover onDone={done} />;
  if (path === '/pair' && !session) return <Pair onDone={done} />;
  if (!session) return <Welcome />;
  if (!circle) return <p className="page">{t('loading')}</p>;
  return <Main circle={circle} info={info} onSignedOut={signedOut} />;
}
