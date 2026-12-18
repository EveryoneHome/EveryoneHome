// Renders the PNG versions of the brand assets and the social card from the
// SVGs in this folder. Needs the web app's dev dependencies (npm ci in web/): node brand/render.mjs
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
// Playwright comes from the web app's dev dependencies.
const { chromium } = createRequire(join(here, '../web/package.json'))('playwright');
const svg = (n) => readFileSync(join(here, n), 'utf8');
const fonts = join(here, '../web/node_modules/@fontsource-variable');
const font = (f) => readFileSync(join(fonts, f)).toString('base64');

const browser = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {});
const page = await browser.newPage();

async function shot(html, w, h, out, scale = 1, transparent = true) {
  await page.setViewportSize({ width: w, height: h });
  await page.setContent(`<!doctype html><html><head><style>
    @font-face { font-family: B; src: url(data:font/woff2;base64,${font('bricolage-grotesque/files/bricolage-grotesque-latin-wght-normal.woff2')}); }
    @font-face { font-family: I; src: url(data:font/woff2;base64,${font('inter/files/inter-latin-wght-normal.woff2')}); }
    html, body { margin: 0; background: transparent; }
    svg { display: block; }
  </style></head><body>${html}</body></html>`);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: join(here, out), omitBackground: transparent, clip: { x: 0, y: 0, width: w, height: h }, scale: scale === 1 ? 'css' : 'device' });
}

const logo = svg('logo.svg').replace('<svg ', '<svg width="1024" height="1024" ');
await shot(logo, 1024, 1024, 'logo-1024.png');
await shot(svg('logo.svg').replace('<svg ', '<svg width="256" height="256" '), 256, 256, 'logo-256.png');
for (const n of ['wordmark', 'wordmark-light']) {
  const s = svg(`${n}.svg`);
  const w = Number(s.match(/width="(\d+)"/)[1]);
  await shot(s.replace(/width="\d+" height="80"/, `width="${w * 2}" height="160"`), w * 2, 160, `${n}.png`);
}

// Web app icons: Android/Chrome PNGs, a maskable one (full-bleed, mark in
// the safe zone) and the iPhone home-screen icon.
const web = (n) => `../web/public/${n}`;
await shot(svg('logo.svg').replace('<svg ', '<svg width="192" height="192" '), 192, 192, web('icon-192.png'));
await shot(svg('logo.svg').replace('<svg ', '<svg width="512" height="512" '), 512, 512, web('icon-512.png'));
const inner = svg('logo.svg').replace(/<rect[^>]*\/>/, '').replace(/^<svg[^>]*>/, '').replace('</svg>', '');
const fullBleed = (size) => `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 64 64"><rect width="64" height="64" fill="#2F6B66"/>${inner}</svg>`;
await shot(fullBleed(512), 512, 512, web('icon-maskable-512.png'), 1, false);
await shot(fullBleed(180), 180, 180, web('apple-touch-icon.png'), 1, false);
// iOS masks the app icon itself: a full-bleed square, no transparency.
await shot(fullBleed(1024), 1024, 1024, '../mobile/ios/EveryoneHome/Assets.xcassets/AppIcon.appiconset/icon-1024.png', 1, false);
await shot(svg('logo-light.svg').replace('<svg ', '<svg width="1024" height="1024" '), 1024, 1024, 'logo-light-1024.png');

// Social card, 1200×630.
const mark = svg('logo.svg').replace('<svg ', '<svg width="120" height="120" ');
await shot(`<div style="width:1200px;height:630px;background:#F7F3EC;display:flex;flex-direction:column;justify-content:center;padding:0 96px;box-sizing:border-box;position:relative;overflow:hidden">
  <div style="position:absolute;right:-120px;top:-120px;width:560px;height:560px;border-radius:50%;background:#EEF4F2"></div>
  <div style="position:absolute;right:120px;bottom:-160px;width:360px;height:360px;border-radius:50%;background:#EFE8DC"></div>
  <div style="position:relative">${mark}
  <h1 style="font:700 76px/1.05 B;color:#2B2A27;margin:40px 0 20px;letter-spacing:-1px">Know your people<br>got home <span style="color:#2F6B66">safe.</span></h1>
  <p style="font:500 30px I;color:#4A463F;margin:0">Free · Open source · End-to-end encrypted · Self-hosted</p></div>
</div>`, 1200, 630, '../site/assets/og.png', 1, false);

await browser.close();
console.log('rendered brand PNGs');
