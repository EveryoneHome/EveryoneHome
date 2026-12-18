// Runs axe on every page of the built site, light and dark, phone and desktop.
// Serve site/dist on SITE_URL (default http://localhost:8765) first.
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const req = createRequire(join(here, '../web/package.json'));
const { chromium } = req('playwright');
const { AxeBuilder } = req('@axe-core/playwright');
const base = process.env.SITE_URL || 'http://localhost:8765';
const pages = ['', 'invited/', 'press/', 'privacy/', 'guide/', 'try/', 'compare/', 'who/'].flatMap((p) => ['/', '/it/', '/de/'].map((l) => l + p));

const browser = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {});
let failed = 0;
for (const scheme of ['light', 'dark']) {
  for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 900 }]) {
    const ctx = await browser.newContext({ viewport, colorScheme: scheme });
    for (const p of pages) {
      const page = await ctx.newPage();
      await page.goto(base + p);
      const res = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
      for (const v of res.violations) {
        failed++;
        console.log(`${scheme} ${viewport.width} ${p}: ${v.id} ${v.help}\n  ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join('\n  ')}`);
      }
      await page.close();
    }
    await ctx.close();
  }
}
await browser.close();
if (failed) { console.log(`${failed} accessibility problems`); process.exit(1); }
console.log(`axe: ${pages.length} pages × 4 variants, no problems`);
