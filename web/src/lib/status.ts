import { duration, formatTime, t } from '../i18n';
import type { Person, Place } from './state';

/** A person's state in words, calm and short: "At school for 2 hours". */
export function statusOf(p: Person, places: Place[], sos: string[] = []): string {
  if (sos.includes(p.id)) return t('statusSos');
  if (p.role === 'viewer') return t('statusViewer');
  if (p.pausedUntil === -1) return t('statusPaused');
  if (p.pausedUntil > Date.now() / 1000) return t('statusPausedUntil', { time: formatTime(p.pausedUntil) });
  const l = p.loc;
  if (!l) return t('statusNoNews');
  const place = l.place ? places.find((x) => x.id === l.place) : undefined;
  if (place) {
    if (l.since && Date.now() / 1000 - l.since > 600) return t('statusAtPlaceFor', { place: place.name, duration: duration(l.since) });
    return t('statusAtPlace', { place: place.name });
  }
  if (l.mode === 'moving') return t('statusMoving');
  return t('statusOut');
}

export function simpleStatusOf(p: Person, places: Place[]): string {
  const name = p.profile.name;
  if (p.pausedUntil === -1 || p.pausedUntil > Date.now() / 1000) return t('simpleIsPaused', { name });
  const place = p.loc?.place ? places.find((x) => x.id === p.loc!.place) : undefined;
  if (place) return t('simpleIsAt', { name, place: place.name });
  if (p.loc?.mode === 'moving') return t('simpleIsMoving', { name });
  return t('simpleIsOut', { name });
}
