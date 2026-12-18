// Builds the EveryoneHome website into site/dist: plain HTML and CSS, no
// JavaScript of its own, no cookies. The one optional script is a
// self-hosted, cookieless visit counter (Umami), set in site.config.json.
// Run: node site/build.mjs
import { crc32 } from 'node:zlib';
import { mkdirSync, writeFileSync, readFileSync, copyFileSync, existsSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import en from './i18n/en.mjs';
import it from './i18n/it.mjs';
import de from './i18n/de.mjs';
import pagesEn from './i18n/pages-en.mjs';
import pagesIt from './i18n/pages-it.mjs';
import pagesDe from './i18n/pages-de.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const out = join(here, 'dist');
const cfg = JSON.parse(readFileSync(join(here, 'site.config.json'), 'utf8'));
// A deployment can set its own addresses without editing the file.
if (process.env.SITE_BASE_URL) cfg.baseUrl = process.env.SITE_BASE_URL.replace(/\/+$/, '');
if (process.env.SITE_DEMO_URL) cfg.demoUrl = process.env.SITE_DEMO_URL;
// Visit counting: SITE_ANALYTICS_SRC and SITE_ANALYTICS_ID override the file;
// SITE_ANALYTICS_SRC=off turns it off (forks start with their own config).
if (process.env.SITE_ANALYTICS_SRC === 'off') delete cfg.analytics;
else if (process.env.SITE_ANALYTICS_SRC) cfg.analytics = { ...cfg.analytics, src: process.env.SITE_ANALYTICS_SRC, websiteId: process.env.SITE_ANALYTICS_ID || cfg.analytics?.websiteId };
const counter = cfg.analytics?.src && cfg.analytics?.websiteId ? cfg.analytics : null;
export const analyticsOrigin = counter ? new URL(counter.src).origin : '';
// Release news by email: a plain form that posts to the newsletter service.
const news = cfg.newsletter?.action ? cfg.newsletter : null;
export const formOrigin = news ? new URL(news.action).origin : '';
// With a counter the privacy copy says so, honestly, in every language.
const copy = (l) => {
  if (!counter) return l;
  const { point, footer, item } = l.counted;
  return {
    ...l,
    privacy: { ...l.privacy, points: l.privacy.points.map((p, i) => (i === 2 ? point : p)) },
    footer: { ...l.footer, noTrackers: footer },
    privacyPage: { ...l.privacyPage, items: l.privacyPage.items.map((p, i) => (i === 1 ? item : p)) },
  };
};
const withPages = (l, p) => ({ ...l, ...p, nav: { ...l.nav, ...p.nav } });
const langs = [withPages(en, pagesEn), withPages(it, pagesIt), withPages(de, pagesDe)].map(copy);
const repo = cfg.repo;
const blob = (p) => `${repo}/blob/main/${p}`;
const tree = (p) => `${repo}/tree/main/${p}`;
const demoHref = cfg.demoUrl || blob('docs/demo.md');

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// Strings may hold a <br>; everything else is escaped.
const rich = (s) => esc(s).replace(/&lt;br&gt;/g, ' <br>');
const prefix = (l) => (l.lang === 'en' ? '/' : `/${l.lang}/`);
const palette = ['#E8B48C', '#D9A9BC', '#A9C6D8', '#A8C4A2', '#E3C77D', '#C3B1E1', '#9FC2BC', '#E6A39A'];

const platforms = [
  ['Docker Compose', 'deploy'], ['Home Assistant', 'deploy/homeassistant'], ['Umbrel', 'deploy/umbrel'],
  ['CasaOS', 'deploy/casaos'], ['Runtipi', 'deploy/runtipi'], ['TrueNAS', 'deploy/truenas'], ['Unraid', 'deploy/unraid'],
  ['Synology', 'deploy/synology'], ['Portainer', 'deploy/portainer'], ['Podman', 'deploy/podman'], ['Cosmos', 'deploy/cosmos'],
  ['Coolify', 'deploy/coolify'], ['CapRover', 'deploy/caprover'], ['Dokploy', 'deploy/dokploy'], ['Easypanel', 'deploy/easypanel'],
  ['Kubernetes (Helm)', 'deploy/helm'], ['Fly.io', 'deploy/fly'], ['Render', 'deploy/render'], ['Railway', 'deploy/railway'],
  ['Debian / RPM / Alpine', 'packaging'],
];

const logo = (size = 36) => `<svg class="logo" width="${size}" height="${size}" viewBox="0 0 64 64" aria-hidden="true"><rect width="64" height="64" rx="16" fill="#2F6B66"/><path d="M33.37 15.47 L46.08 26.34 Q47.9 27.9 47.9 30.3 L47.9 47 Q47.9 49.6 45.3 49.6 L18.7 49.6 Q16.1 49.6 16.1 47 L16.1 30.3 Q16.1 27.9 17.92 26.34 L30.63 15.47 Q32 14.3 33.37 15.47 Z" fill="none" stroke="#F7F3EC" stroke-width="3" stroke-linejoin="round"/><path d="M26.8 37.2 A5.2 5.2 0 0 1 37.2 37.2 L37.2 44.8 Q37.2 46 36 46 L28 46 Q26.8 46 26.8 44.8 Z" fill="#E8B48C"/></svg>`;

// A hand-drawn style map: river, park, streets, and the circle's places.
const mapArt = () => `<svg class="mapart" viewBox="0 0 360 420" aria-hidden="true" preserveAspectRatio="xMidYMid slice">
<rect width="360" height="420" fill="#F3EDE2"/>
<path d="M-10 300 C 60 270, 110 330, 180 300 S 300 250, 380 280 L380 330 C 300 300, 250 350, 180 345 S 60 320, -10 350Z" fill="#CFE0DC"/>
<rect x="210" y="40" width="120" height="90" rx="22" fill="#DCE8D3"/>
<circle cx="250" cy="80" r="9" fill="#C8DCBE"/><circle cx="285" cy="95" r="12" fill="#C8DCBE"/>
<g stroke="#FFFFFF" stroke-width="12" stroke-linecap="round" fill="none">
<path d="M-10 170 L380 150"/><path d="M120 -10 L150 440"/><path d="M40 -10 C 60 120, 30 260, 70 440"/><path d="M-10 60 L380 30"/><path d="M200 160 L330 230 L380 230"/>
</g>
<g stroke="#E9E1D3" stroke-width="4" stroke-linecap="round" fill="none">
<path d="M-10 230 L130 220"/><path d="M160 90 L210 360"/><path d="M260 150 L290 420"/><path d="M-10 390 L380 380"/>
</g>
<circle cx="88" cy="112" r="34" fill="#2F6B66" fill-opacity=".1" stroke="#2F6B66" stroke-opacity=".35" stroke-dasharray="4 4"/>
<circle cx="262" cy="196" r="30" fill="#2F6B66" fill-opacity=".1" stroke="#2F6B66" stroke-opacity=".35" stroke-dasharray="4 4"/>
<path d="M150 250 C 170 230, 190 215, 215 205" stroke="#2F6B66" stroke-width="3" stroke-dasharray="1 7" stroke-linecap="round" fill="none"/>
</svg>`;

// Feature icons: one hand-drawn line set (24 px grid, round caps), teal on a
// soft tile, so they look the same on every system, unlike emoji.
const icons = {
  map: '<path d="M9 4 3 6.5v13.5l6-2.5 6 2.5 6-2.5V4l-6 2.5z"/><path d="M9 4v13.5M15 6.5V20"/>',
  places: '<path d="M12 21s-6.5-6-6.5-11a6.5 6.5 0 0 1 13 0c0 5-6.5 11-6.5 11z"/><path d="M9.5 11.5 12 9.3l2.5 2.2v2.5h-5z"/>',
  sos: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="3.75"/><path d="m5.6 5.6 3.75 3.75M14.65 14.65l3.75 3.75M18.4 5.6l-3.75 3.75M9.35 14.65 5.6 18.4"/>',
  simple: '<path d="m3 19 5.5-14L14 19M5.2 14h6.6"/><path d="m14.5 19 3.25-8L21 19M15.6 16.3h4.3"/>',
  bell: '<path d="M6 10a6 6 0 0 1 12 0c0 5 2 7 2 7H4s2-2 2-7"/><path d="M10 20.5a2.2 2.2 0 0 0 4 0"/>',
  key: '<circle cx="8" cy="15" r="4.5"/><path d="m11.3 11.7 8.7-8.7M16.5 6.5l2.5 2.5M14 9l2 2"/>',
  assistant: '<path d="M4 5.5A1.5 1.5 0 0 1 5.5 4h13A1.5 1.5 0 0 1 20 5.5v9a1.5 1.5 0 0 1-1.5 1.5H10l-4.5 4v-4h0A1.5 1.5 0 0 1 4 14.5z"/><path d="M12 7.2v5.6M9.2 10h5.6"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.8 2.7 2.8 15.3 0 18M12 3c-2.8 2.7-2.8 15.3 0 18"/>',
  android: '<rect x="6.5" y="2.5" width="11" height="19" rx="2.5"/><path d="M12 7.5v7M9 11.5l3 3 3-3M10.5 18.5h3"/>',
  phone: '<rect x="6.5" y="2.5" width="11" height="19" rx="2.5"/><path d="M10.5 18.5h3"/>',
  browser: '<rect x="3" y="4.5" width="18" height="15" rx="2.5"/><path d="M3 9h18M6.5 6.8h.01M9 6.8h.01"/>',
};
// Small inline icon for links (Discord and friends), like OpenTodo's site.
const chatIcon = `<svg class="licon" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M16 10a2 2 0 0 1-2 2H6.828a2 2 0 0 0-1.414.586l-2.202 2.202A.71.71 0 0 1 2 14.286V4a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/><path d="M20 9a2 2 0 0 1 2 2v10.286a.71.71 0 0 1-1.212.502l-2.202-2.202A2 2 0 0 0 17.172 19H10a2 2 0 0 1-2-2v-1"/></svg>`;

const icon = (n) => `<span class="ficon" aria-hidden="true"><svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${icons[n] ?? icons.places}</svg></span>`;

const avatar = (glyph, i, cls = '') => `<span class="av ${cls}" style="--c:${palette[[3, 1, 2, 0][i % 4]]}">${esc(glyph)}</span>`;

const phone = (l) => {
  const m = l.mock;
  const pins = [[88, 112], [262, 196], [150, 250], [300, 330]];
  return `<div class="phone" role="img" aria-label="${esc(m.circle)}: ${esc(m.status)}">
  <div class="screen">
    ${mapArt()}
    ${m.people.map((p, i) => `<span class="pin" style="left:${(pins[i][0] / 360) * 100}%;top:${(pins[i][1] / 420) * 62}%">${avatar(p[2], i)}</span>`).join('')}
    <div class="chip"><strong>${esc(m.circle)}</strong><span>${esc(m.status)}</span></div>
    <span class="sos">SOS</span>
    <div class="sheet"><span class="grip"></span>
      ${m.people.map((p, i) => `<div class="row">${avatar(p[2], i, 'ring')}<div><strong>${esc(p[0])}</strong><span>${esc(p[1])}</span></div></div>`).join('')}
    </div>
  </div>
  <div class="toast">${logo(22)}<span>${esc(m.toast)}</span></div>
</div>`;
};

const head = (l, title, desc, path) => `<!doctype html>
<html lang="${l.lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<meta name="theme-color" content="#2F6B66">
<meta name="referrer" content="no-referrer">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:type" content="website">
${cfg.baseUrl ? `<meta property="og:image" content="${cfg.baseUrl}/assets/og.png">` : ''}
<link rel="icon" href="/assets/logo.svg" type="image/svg+xml">
<link rel="stylesheet" href="/assets/site.css">
${langs.map((x) => `<link rel="alternate" hreflang="${x.lang}" href="${cfg.baseUrl}${prefix(x)}${path}">`).join('\n')}
${counter ? `<script defer src="${esc(counter.src)}" data-website-id="${esc(counter.websiteId)}"></script>` : ''}
</head>`;

const header = (l, path) => `<a class="skip" href="#main">${l.lang === 'it' ? 'Vai al contenuto' : l.lang === 'de' ? 'Zum Inhalt' : 'Skip to content'}</a>
<header class="top"><div class="wrap">
  <a class="brand" href="${prefix(l)}">${logo()}<span>EveryoneHome</span></a>
  <nav aria-label="Main">
    <a href="${prefix(l)}#how">${esc(l.nav.how)}</a>
    <a href="${prefix(l)}#privacy">${esc(l.nav.privacy)}</a>
    <a href="${prefix(l)}try/">${esc(l.nav.try)}</a>
    <a href="${prefix(l)}#apps">${esc(l.nav.download)}</a>
    ${cfg.discord ? `<a href="${esc(cfg.discord)}">${esc(l.nav.discord)}</a>` : ''}
    <a href="${repo}">${esc(l.nav.github)}</a>
  </nav>
  <nav class="langs" aria-label="Language">${langs.map((x) => `<a href="${prefix(x)}${path}" hreflang="${x.lang}" lang="${x.lang}"${x.lang === l.lang ? ' aria-current="true"' : ''}>${x.lang.toUpperCase()}</a>`).join('')}</nav>
</div></header>`;

const footer = (l) => `<footer class="foot"><div class="wrap">
  <div><a class="brand" href="${prefix(l)}">${logo(28)}<span>EveryoneHome</span></a><p>${esc(l.footer.tagline)}</p></div>
  <div class="links">
    <a href="${prefix(l)}guide/">${esc(l.guide.title)}</a>
    <a href="${prefix(l)}try/">${esc(l.tryPage.title)}</a>
    <a href="${prefix(l)}compare/">${esc(l.nav.compare)}</a>
    <a href="${prefix(l)}who/">${esc(l.nav.who)}</a>
    <a href="${prefix(l)}invited/">${esc(l.invited.eyebrow)}</a>
    <a href="${prefix(l)}press/">${esc(l.nav.press)}</a>
    <a href="${prefix(l)}privacy/">${esc(l.nav.privacy)}</a>
    <a href="${repo}">GitHub</a>
  </div>
  ${cfg.discord ? `<nav class="foot-community" aria-label="${esc(l.community.label)}"><a href="${esc(cfg.discord)}" data-discord>${chatIcon}${esc(l.community.footer)}</a></nav>` : ''}
  <p class="small">${esc(l.footer.license)} ${esc(l.footer.noTrackers)}</p>
</div></footer>`;

const page = (l, path, title, desc, body) => `${head(l, title, desc, path)}
<body>
${header(l, path)}
<main id="main">
${body}
</main>
${footer(l)}
</body>
</html>
`;

const newsForm = (l, id) => `<form class="news-form" action="${esc(news.action)}" method="post">
      <label for="${id}">${esc(l.updates.label)}</label>
      <div class="news-row"><input type="email" name="email" id="${id}" required autocomplete="email" inputmode="email" placeholder="${esc(l.updates.placeholder)}"><button class="btn" type="submit">${esc(l.updates.submit)}</button></div>
    </form>`;

const home = (l) => page(l, '', l.meta.title, l.meta.description, `
${news || cfg.discord ? `<section class="early-band" aria-labelledby="early-title"><div class="wrap early-grid">
  <div>
    <span class="pill">${esc(l.updates.badge)}</span>
    <h2 id="early-title">${esc(l.updates.bandTitle)}</h2>
    <p>${esc(news ? l.updates.bandText : l.updates.bandTextChat)}</p>
  </div>
  <div>
    ${news ? `${newsForm(l, 'band-email')}
    <p class="small">${esc(l.updates.bandPrivacy.replace('{name}', news.name))} <a href="#updates">${esc(l.updates.more)}</a></p>` : ''}
    ${cfg.discord ? (news ? `<p class="small band-discord"><a href="${esc(cfg.discord)}" data-discord>${chatIcon}${esc(l.community.band)}</a></p>` : `<p><a class="btn band-cta" href="${esc(cfg.discord)}" data-discord>${chatIcon}${esc(l.community.cta)}</a></p>
    <p class="small">${esc(l.community.bandSmall)}</p>`) : ''}
  </div>
</div></section>
` : ''}<section class="hero"><div class="wrap hero-grid">
  <div>
    <p class="eyebrow">${esc(l.hero.eyebrow)}</p>
    <h1>${rich(l.hero.title)}</h1>
    <p class="lead">${esc(l.hero.lead)}</p>
    <p class="ctas"><a class="btn" href="${demoHref}">${esc(l.hero.ctaDemo)}</a><a class="btn ghost" href="#install">${esc(l.hero.ctaInstall)}</a></p>
    <p class="note">${esc(l.hero.note)}</p>

  </div>
  ${phone(l)}
</div></section>

<section class="values"><div class="wrap grid4">
  ${l.values.map(([t, d]) => `<div class="value"><h2>${esc(t)}</h2><p>${esc(d)}</p></div>`).join('')}
</div></section>

<section id="how"><div class="wrap">
  <h2 class="title">${esc(l.how.title)}</h2>
  <ol class="steps">${l.how.steps.map(([t, d], i) => `<li><span class="num">${i + 1}</span><h3>${esc(t)}</h3><p>${esc(d)}</p></li>`).join('')}</ol>
</div></section>

<section class="soft"><div class="wrap">
  <h2 class="title">${esc(l.features.title)}</h2>
  <div class="features">${l.features.items.map(([e, t, d]) => `<div class="card">${icon(e)}<h3>${esc(t)}</h3><p>${esc(d)}</p></div>`).join('')}</div>
</div></section>

<section id="privacy"><div class="wrap">
  <h2 class="title">${esc(l.privacy.title)}</h2>
  <p class="lead narrow">${esc(l.privacy.lead)}</p>
  <div class="grid2">${l.privacy.points.map(([t, d]) => `<div class="point"><h3>${esc(t)}</h3><p>${esc(d)}</p></div>`).join('')}</div>
  <p class="links-row"><a href="${blob('docs/threat-model.md')}">${esc(l.privacy.linkThreat)} →</a><a href="${blob('docs/privacy-policy.md')}">${esc(l.privacy.linkPolicy)} →</a></p>
</div></section>

<section class="soft"><div class="wrap">
  <h2 class="title">${esc(l.compare.title)}</h2>
  <div class="table-wrap" tabindex="0" role="region" aria-label="${esc(l.compare.title)}"><table class="compare">
    <thead><tr>${l.compare.cols.map((c, i) => (i === 0 ? '<td></td>' : `<th scope="col"${i === 1 ? ' class="us"' : ''}>${esc(c)}</th>`)).join('')}</tr></thead>
    <tbody>${l.compare.rows.map((r) => `<tr><th scope="row">${esc(r[0])}</th><td class="us">${esc(r[1])}</td><td>${esc(r[2])}</td></tr>`).join('')}</tbody>
  </table></div>
  <p class="links-row"><a href="${prefix(l)}compare/">${esc(l.comparePage.title)} →</a><a href="${prefix(l)}who/">${esc(l.whoPage.title)} →</a></p>
</div></section>

<section id="install"><div class="wrap">
  <h2 class="title">${esc(l.install.title)}</h2>
  <p class="lead narrow">${esc(l.install.lead)}</p>
  <h3>${esc(l.install.docker)}</h3>
  <pre class="code" tabindex="0"><code>docker run -d --name everyonehome -p 8080:8080 \\
  -v everyonehome:/data ${esc(cfg.image)}</code></pre>
  <h3>${esc(l.install.platforms)}</h3>
  <ul class="platforms">${platforms.map(([n, p]) => `<li><a href="${tree(p)}">${esc(n)}</a></li>`).join('')}</ul>
  <p class="links-row"><a href="${prefix(l)}try/">${esc(l.tryPage.title)} →</a><a href="${blob('docs/install.md')}">${esc(l.install.guide)} →</a></p>
</div></section>

<section id="apps" class="soft"><div class="wrap">
  <h2 class="title">${esc(l.download.title)}</h2>
  <p class="lead narrow">${esc(l.download.lead)}</p>
  <div class="grid3">
    <a class="card dl" href="${repo}/releases">${icon('android')}<h3>${esc(l.download.android)}</h3><p>${esc(l.download.androidNote)}</p></a>
    <div class="card dl">${icon('phone')}<h3>${esc(l.download.ios)}</h3><p>${esc(l.download.iosNote)}</p></div>
    <div class="card dl">${icon('browser')}<h3>${esc(l.download.web)}</h3><p>${esc(l.download.webNote)}</p></div>
  </div>
</div></section>

${news ? `<section id="updates"><div class="wrap narrow-wrap">
  <div class="card calm news">
    <h2>${esc(l.updates.title)}</h2>
    <p>${esc(l.updates.lead)}</p>
    ${newsForm(l, 'news-email')}
    <p class="small">${esc(l.updates.privacy.replace('{name}', news.name))} <a href="${esc(news.link)}">${esc(l.updates.powered.replace('{name}', news.name))}</a></p>
  </div>
</div></section>
` : ''}<section><div class="wrap narrow-wrap">
  <h2 class="title">${esc(l.faq.title)}</h2>
  ${l.faq.items.map(([q, a]) => `<details class="faq"><summary>${esc(q)}</summary><p>${esc(a)}</p></details>`).join('')}
</div></section>`);

const invited = (l) => {
  const v = l.invited;
  return page(l, 'invited/', `${v.meta} · EveryoneHome`, v.lead, `
<section class="hero small-hero"><div class="wrap narrow-wrap">
  <p class="eyebrow">${esc(v.eyebrow)}</p>
  <h1>${esc(v.title)}</h1>
  <p class="lead">${esc(v.lead)}</p>
</div></section>
<section><div class="wrap narrow-wrap">
  <div class="grid2">
    <div class="card"><h2>${esc(v.seeTitle)}</h2><ul class="ticks">${v.see.map((s) => `<li>${esc(s)}</li>`).join('')}</ul></div>
    <div class="card"><h2>${esc(v.youTitle)}</h2><ul class="ticks">${v.you.map((s) => `<li>${esc(s)}</li>`).join('')}</ul></div>
  </div>
  <div class="card calm"><h2>🔐 ${esc(v.privacyTitle)}</h2><p>${esc(v.privacy)}</p></div>
  <h2 class="title">${esc(v.stepsTitle)}</h2>
  <ol class="steps compact">${v.steps.map((s, i) => `<li><span class="num">${i + 1}</span><p>${esc(s)}</p></li>`).join('')}</ol>
  <p class="ctas"><a class="btn" href="${prefix(l)}#apps">${esc(v.cta)}</a></p>
  <p class="note">${esc(v.openHelp)}</p>
  <p class="note">${esc(v.notSure)}</p>
  <p class="links-row"><a href="${prefix(l)}guide/">${esc(l.guide.title)} →</a></p>
</div></section>`);
};

const colors = [['Teal', '#2F6B66'], ['Teal dark', '#1F4D49'], ['Cream', '#F7F3EC'], ['Sand', '#EFE8DC'], ['Ink', '#2B2A27'], ['SOS', '#B4492F'], ['Peach', '#E8B48C'], ['Rose', '#D9A9BC'], ['Sky', '#A9C6D8'], ['Sage', '#A8C4A2']];

const press = (l) => {
  const p = l.press;
  const shots = existsSync(join(here, 'assets/screens')) ? readdirSync(join(here, 'assets/screens')).filter((f) => f.endsWith('.png') && f.includes(`-${l.lang}`)) : [];
  return page(l, 'press/', `${p.meta} · EveryoneHome`, p.lead, `
<section class="hero small-hero"><div class="wrap narrow-wrap">
  <h1>${esc(p.title)}</h1>
  <p class="lead">${esc(p.lead)}</p>
</div></section>
<section><div class="wrap narrow-wrap">
  <h2>${esc(p.shortTitle)}</h2><p class="quote">${esc(p.short)}</p>
  <h2>${esc(p.aboutTitle)}</h2><p>${esc(p.about)}</p>
  <h2>${esc(p.factsTitle)}</h2>
  <dl class="facts">${p.facts.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>
  <h2>${esc(p.logoTitle)}</h2>
  <div class="logos">
    <figure class="logo-card light">${logo(96)}<figcaption><a href="/assets/brand/logo.svg" download>SVG</a> · <a href="/assets/brand/logo-1024.png" download>PNG</a></figcaption></figure>
    <figure class="logo-card wordmark light"><img src="/assets/brand/wordmark.svg" alt="EveryoneHome" width="360" height="64"><figcaption><a href="/assets/brand/wordmark.svg" download>SVG</a> · <a href="/assets/brand/wordmark.png" download>PNG</a></figcaption></figure>
    <figure class="logo-card wordmark dark"><img src="/assets/brand/wordmark-light.svg" alt="EveryoneHome" width="360" height="64"><figcaption><a href="/assets/brand/wordmark-light.svg" download>SVG</a> · <a href="/assets/brand/wordmark-light.png" download>PNG</a></figcaption></figure>
  </div>
  <p class="note">${esc(p.usage)} <a href="/assets/brand/everyonehome-press-kit.zip" download>ZIP</a></p>
  <h2>${esc(p.colorsTitle)}</h2>
  <ul class="swatches">${colors.map(([n, c]) => `<li><span style="background:${c}"></span><strong>${n}</strong><code>${c}</code></li>`).join('')}</ul>
  <h2>${esc(p.typeTitle)}</h2>
  <p><span class="display-sample">Bricolage Grotesque</span> · <span>Inter</span></p><p>${esc(p.typeBody)}</p>
  ${shots.length ? `<h2>${esc(p.shotsTitle)}</h2><div class="shots">${shots.map((f) => `<a href="/assets/screens/${f}"><img src="/assets/screens/${f}" alt="${esc(l.mock.circle)}: ${esc(l.mock.status)}" loading="lazy"></a>`).join('')}</div>` : ''}
  <h2>${esc(p.contactTitle)}</h2><p><a href="${repo}/issues">${esc(p.contact)}</a></p>
</div></section>`);
};

const guide = (l) => {
  const g = l.guide;
  return page(l, 'guide/', `${g.meta} · EveryoneHome`, g.lead, `
<section class="hero small-hero"><div class="wrap narrow-wrap"><h1>${esc(g.title)}</h1><p class="lead">${esc(g.lead)}</p></div></section>
<section><div class="wrap narrow-wrap">
  <nav class="toc" aria-label="${esc(g.title)}"><ol>${g.sections.map(([t], i) => `<li><a href="#s${i + 1}">${esc(t)}</a></li>`).join('')}</ol></nav>
  ${g.sections.map(([t, ps], i) => `<h2 id="s${i + 1}">${esc(t)}</h2>${ps.map((p) => `<p>${esc(p)}</p>`).join('')}`).join('\n  ')}
</div></section>`);
};

const privacyPage = (l) => {
  const p = l.privacyPage;
  return page(l, 'privacy/', `${p.meta} · EveryoneHome`, p.lead, `
<section class="hero small-hero"><div class="wrap narrow-wrap"><h1>${esc(p.title)}</h1><p class="lead">${esc(p.lead)}</p></div></section>
<section><div class="wrap narrow-wrap">
  ${(news ? [...p.items.slice(0, -1), l.updates.item.map((x) => x.replace('{name}', news.name)), ...p.items.slice(-1)] : p.items).map(([t, d]) => `<h2>${esc(t)}</h2><p>${esc(d)}</p>`).join('')}
  <p class="links-row"><a href="${blob('docs/privacy-policy.md')}">${esc(p.linkPolicy)} →</a><a href="${blob('docs/threat-model.md')}">${esc(p.linkThreat)} →</a></p>
</div></section>`);
};

// Words that make it sound like a control app. Kept in sync with the app's test.
export const banned = /\b(track(s|ed|ing)?|monitor\w*|surveil\w*|spy\w*|stalk\w*|control\w*|kontroll\w*|überwach\w*|orten|tracciar\w*|traccia(mento|re)|sorvegli\w*|controll\w*|monitorar\w*|spiare)\b/i;

function write(rel, html) {
  const f = join(out, rel);
  mkdirSync(dirname(f), { recursive: true });
  writeFileSync(f, html);
}

function copyDir(src, dst, keep = () => true) {
  if (!existsSync(src)) return;
  mkdirSync(dst, { recursive: true });
  for (const e of readdirSync(src, { withFileTypes: true })) {
    if (e.isDirectory()) copyDir(join(src, e.name), join(dst, e.name), keep);
    else if (keep(e.name)) copyFileSync(join(src, e.name), join(dst, e.name));
  }
}

// A tiny store-only ZIP writer, so the press kit needs no extra tools.
function zip(files) {
  const parts = [], central = [];
  let offset = 0;
  for (const [name, data] of files) {
    const n = Buffer.from(name), crc = crc32(data) >>> 0;
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt32LE(crc, 14);
    h.writeUInt32LE(data.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt32LE(crc, 16);
    c.writeUInt32LE(data.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(offset, 42);
    parts.push(h, n, data); central.push(c, n);
    offset += 30 + n.length + data.length;
  }
  const cd = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cd, end]);
}


// A line starting with "$ " is a command, "> " a tip; everything else is text.
const para = (s) => (s.startsWith('$ ') ? `<pre class="code" tabindex="0"><code>${esc(s.slice(2).replace('{image}', cfg.image))}</code></pre>` : s.startsWith('> ') ? `<p class="tip">${esc(s.slice(2))}</p>` : `<p>${esc(s)}</p>`);

const tryPage = (l) => {
  const g = l.tryPage;
  return page(l, 'try/', `${g.meta} · EveryoneHome`, g.lead, `
<section class="hero small-hero"><div class="wrap narrow-wrap"><h1>${esc(g.title)}</h1><p class="lead">${esc(g.lead)}</p>
  <p class="ctas"><a class="btn ghost" href="${demoHref}">${esc(l.hero.ctaDemo)}</a></p></div></section>
<section><div class="wrap narrow-wrap">
  ${g.sections.map(([t, ps], i) => `<h2 id="s${i + 1}">${esc(t)}</h2>${ps.map(para).join('')}`).join('\n  ')}
  <p class="links-row"><a href="${blob('docs/install.md')}">${esc(l.install.guide)} →</a></p>
</div></section>`);
};

const comparePage = (l) => {
  const g = l.comparePage;
  return page(l, 'compare/', `${g.meta}`, g.lead, `
<section class="hero small-hero"><div class="wrap narrow-wrap"><h1>${esc(g.title)}</h1><p class="lead">${esc(g.lead)}</p></div></section>
<section><div class="wrap">
  <div class="table-wrap" tabindex="0" role="region" aria-label="${esc(g.title)}"><table class="compare wide">
    <thead><tr>${g.cols.map((c, i) => (i === 0 ? '<td></td>' : `<th scope="col"${i === 1 ? ' class="us"' : ''}>${esc(c)}</th>`)).join('')}</tr></thead>
    <tbody>${g.rows.map((r) => `<tr><th scope="row">${esc(r[0])}</th>${r.slice(1).map((c, i) => `<td${i === 0 ? ' class="us"' : ''}>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody>
  </table></div>
  <div class="grid3 notes">${g.notes.map(([t, d]) => `<div class="card"><h3>${esc(t)}</h3><p>${esc(d)}</p></div>`).join('')}</div>
</div></section>`);
};

const whoPage = (l) => {
  const g = l.whoPage;
  const faces = ['places', 'globe', 'simple', 'key', 'map'];
  return page(l, 'who/', `${g.meta} · EveryoneHome`, g.lead, `
<section class="hero small-hero"><div class="wrap narrow-wrap"><h1>${esc(g.title)}</h1><p class="lead">${esc(g.lead)}</p></div></section>
<section><div class="wrap narrow-wrap stories">
  ${g.stories.map(([t, d], i) => `<article class="story">${icon(faces[i % faces.length])}<div><h2>${esc(t)}</h2><p>${esc(d)}</p></div></article>`).join('\n  ')}
  <p class="lead">${esc(g.closing)}</p>
  <p class="ctas"><a class="btn" href="${demoHref}">${esc(l.hero.ctaDemo)}</a><a class="btn ghost" href="${prefix(l)}try/">${esc(l.tryPage.title)}</a></p>
</div></section>`);
};

export function build() {
  rmSync(out, { recursive: true, force: true });
  const pages = [];
  for (const l of langs) {
    const base = l.lang === 'en' ? '' : `${l.lang}/`;
    pages.push([`${base}index.html`, home(l)], [`${base}invited/index.html`, invited(l)], [`${base}press/index.html`, press(l)], [`${base}privacy/index.html`, privacyPage(l)], [`${base}guide/index.html`, guide(l)], [`${base}try/index.html`, tryPage(l)], [`${base}compare/index.html`, comparePage(l)], [`${base}who/index.html`, whoPage(l)]);
  }
  for (const [rel, html] of pages) {
    const text = html.replace(/<[^>]+>/g, ' ');
    const m = text.match(banned);
    if (m) throw new Error(`${rel}: avoid the word "${m[0]}"`);
    write(rel, html);
  }
  copyDir(join(here, 'assets'), join(out, 'assets'));
  copyDir(join(root, 'brand'), join(out, 'assets/brand'), (n) => /\.(svg|png)$/.test(n));
  // Self-hosted fonts from the web app's dependencies, when installed.
  const fonts = [
    ['web/node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2', 'inter.woff2'],
    ['web/node_modules/@fontsource-variable/bricolage-grotesque/files/bricolage-grotesque-latin-wght-normal.woff2', 'bricolage.woff2'],
  ];
  for (const [src, name] of fonts) {
    if (existsSync(join(root, src))) {
      mkdirSync(join(out, 'assets/fonts'), { recursive: true });
      copyFileSync(join(root, src), join(out, 'assets/fonts', name));
    }
  }
  const kit = [];
  for (const f of readdirSync(join(root, 'brand')).filter((f) => /\.(svg|png)$/.test(f))) kit.push([`everyonehome/${f}`, readFileSync(join(root, 'brand', f))]);
  const shotsDir = join(here, 'assets/screens');
  if (existsSync(shotsDir)) for (const f of readdirSync(shotsDir)) kit.push([`everyonehome/images/${f}`, readFileSync(join(shotsDir, f))]);
  for (const l of langs) kit.push([`everyonehome/about-${l.lang}.txt`, Buffer.from(`EveryoneHome\n\n${l.press.short}\n\n${l.press.about}\n\n${repo}\n`)]);
  writeFileSync(join(out, 'assets/brand/everyonehome-press-kit.zip'), zip(kit));
  write('404.html', page(langs[0], '', 'Not found · EveryoneHome', '', `<section class="hero small-hero"><div class="wrap narrow-wrap"><h1>This page wandered off.</h1><p class="lead"><a href="/">Back home →</a></p></div></section>`));
  write('robots.txt', 'User-agent: *\nAllow: /\n');
  return pages.length;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  console.log(`built ${build()} pages into ${out}`);
}
