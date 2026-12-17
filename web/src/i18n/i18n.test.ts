import { describe, expect, it as test } from 'vitest';
import { dicts, t } from './index';

describe('translations', () => {
  test('every language has every key, with the same placeholders', () => {
    const base = dicts.en;
    for (const [lang, d] of Object.entries(dicts)) {
      for (const k of Object.keys(base) as (keyof typeof base)[]) {
        expect(d[k], `${lang}.${k}`).toBeTruthy();
        const want = (base[k].match(/\{\w+\}/g) ?? []).sort().join();
        const got = (d[k].match(/\{\w+\}/g) ?? []).sort().join();
        expect(got, `${lang}.${k} placeholders`).toBe(want);
      }
    }
  });
  test('no surveillance words', () => {
    const banned = /\b(track|tracking|monitor|spy|traccia|monitora|controlla|spia|überwach|verfolg|orten)/i;
    for (const [lang, d] of Object.entries(dicts)) for (const [k, v] of Object.entries(d)) expect(banned.test(v), `${lang}.${k}: ${v}`).toBe(false);
  });
  test('interpolates', () => {
    expect(t('placeRadius', { n: 150 })).toContain('150');
  });
});
