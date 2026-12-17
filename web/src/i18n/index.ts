import { useSyncExternalStore } from 'react';
import { de } from './de';
import { en, type Dict } from './en';
import { it } from './it';

export const languages = { en: 'English', it: 'Italiano', de: 'Deutsch' } as const;
export type Lang = keyof typeof languages;
const dicts: Record<Lang, Dict> = { en, it, de };
export type Key = keyof typeof en;

function detect(): Lang {
  const saved = typeof localStorage !== 'undefined' ? localStorage.getItem('eh.lang') : null;
  if (saved && saved in dicts) return saved as Lang;
  for (const l of typeof navigator !== 'undefined' ? navigator.languages : []) {
    const short = l.slice(0, 2).toLowerCase();
    if (short in dicts) return short as Lang;
  }
  return 'en';
}

let current: Lang = detect();
const listeners = new Set<() => void>();

export function getLang(): Lang {
  return current;
}

export function setLang(l: Lang) {
  current = l;
  localStorage.setItem('eh.lang', l);
  document.documentElement.lang = l;
  listeners.forEach((f) => f());
}

export function t(key: Key, vars: Record<string, string | number> = {}): string {
  const s = dicts[current][key] ?? en[key];
  return s.replace(/\{(\w+)\}/g, (_, k) => (k in vars ? String(vars[k]) : `{${k}}`));
}

export function useLang(): Lang {
  return useSyncExternalStore(
    (f) => {
      listeners.add(f);
      return () => listeners.delete(f);
    },
    () => current,
  );
}

export function formatTime(ts: number): string {
  return new Date(ts * 1000).toLocaleTimeString(current, { hour: '2-digit', minute: '2-digit' });
}

export function ago(ts: number, now = Date.now() / 1000): string {
  const s = Math.max(0, now - ts);
  if (s < 90) return t('now');
  if (s < 3600) return t('minutesAgo', { n: Math.round(s / 60) });
  if (s < 86400 * 2) return t('hoursAgo', { n: Math.round(s / 3600) });
  return t('daysAgo', { n: Math.round(s / 86400) });
}

export function duration(since: number, now = Date.now() / 1000): string {
  const m = Math.max(1, Math.round((now - since) / 60));
  if (m < 60) return t('forMinutes', { n: m });
  const h = Math.round(m / 60);
  return h === 1 ? t('forHour') : t('forHours', { n: h });
}

export { dicts };
