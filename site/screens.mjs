// Renders the phone illustration of each language into site/assets/screens,
// for the press kit. Build and serve site/dist first:
//   node site/build.mjs && (cd site/dist && python3 -m http.server 8765) &
//   node site/screens.mjs
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const { chromium } = createRequire(join(here, '../web/package.json'))('playwright');
const base = process.env.SITE_URL || 'http://localhost:8765';
const outDir = join(here, 'assets/screens');
mkdirSync(outDir, { recursive: true });
const browser = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {});
for (const lang of ['en', 'it', 'de']) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 });
  await page.goto(`${base}${lang === 'en' ? '/' : `/${lang}/`}`);
  await page.evaluate(() => document.fonts.ready);
  await page.addStyleTag({ content: '.toast{animation:none!important}' });
  const box = await page.locator('.phone').boundingBox();
  await page.screenshot({ path: join(outDir, `phone-${lang}.png`), clip: { x: box.x - 60, y: box.y - 30, width: box.width + 90, height: box.height + 60 } });
  await page.close();
}
await browser.close();
console.log('rendered', outDir);
