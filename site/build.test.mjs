// node --test site/build.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, banned, analyticsOrigin, formOrigin } from './build.mjs';

const dist = join(dirname(fileURLToPath(import.meta.url)), 'dist');
const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));

test('builds every page in every language', () => {
  assert.equal(build(), 24);
  for (const lang of ['', 'it/', 'de/']) {
    for (const p of ['index.html', 'invited/index.html', 'press/index.html', 'privacy/index.html', 'guide/index.html', 'try/index.html', 'compare/index.html', 'who/index.html']) {
      const html = readFileSync(join(dist, lang, p), 'utf8');
      assert.match(html, /<html lang="(en|it|de)">/);
      assert.match(html, /<h1>/);
    }
  }
});

test('loads nothing from other sites but the visit counter, and sets no cookies', () => {
  for (const f of walk(dist).filter((f) => f.endsWith('.html') || f.endsWith('.css'))) {
    const s = readFileSync(f, 'utf8');
    // Only links (a href) may point elsewhere; nothing is loaded from other hosts.
    for (const m of s.matchAll(/<(script|img|link|iframe|source)[^>]*(src|href)="(https?:)?\/\/[^"]*"/g)) {
      if (m[0].includes('rel="alternate"')) continue;
      // The one allowed script: the self-hosted, cookieless visit counter.
      if (analyticsOrigin && /^<script defer src="/.test(m[0]) && m[0].includes(`src="${analyticsOrigin}/`)) continue;
      assert.fail(`${f}: loads ${m[0]}`);
    }
    assert.doesNotMatch(s, /url\((https?:)?\/\//, `${f}: external url() in CSS`);
    // No inline scripts, and no script but the counter.
    assert.equal((s.match(/<script/g) || []).length, f.endsWith('.html') && analyticsOrigin ? 1 : 0, `${f}: scripts`);
    assert.doesNotMatch(s, /<script(?![^>]*\ssrc=)/, `${f}: inline script`);
    assert.doesNotMatch(s, /document\.cookie|localStorage/, f);
  }
});

test('never sounds like a control app', () => {
  for (const f of walk(dist).filter((f) => f.endsWith('.html'))) {
    const text = readFileSync(f, 'utf8').replace(/<[^>]+>/g, ' ');
    assert.doesNotMatch(text, banned, f);
  }
  assert.match('we track you', banned);
  assert.match('Kontrolle', banned);
  assert.match('controllo', banned);
  assert.doesNotMatch('no trackers', banned);
});

test('the only form posts to the newsletter service', () => {
  for (const f of walk(dist).filter((f) => f.endsWith('.html'))) {
    for (const m of readFileSync(f, 'utf8').matchAll(/<form[^>]*action="([^"]*)"/g)) {
      assert.ok(formOrigin && m[1].startsWith(`${formOrigin}/`), `${f}: form posts to ${m[1]}`);
    }
  }
});
