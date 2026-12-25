/**
 * Makes the still images of the home page's space scene (apps/web/public/space/v2/still-*.webp)
 * from the scene itself, so the first paint matches the moving picture exactly. The stills are
 * what visitors see before the scene starts, and all they see with reduced motion or no WebGL2.
 *
 * Run it after changing the scene (scripts/space-scene.ts or space-shader.ts), with the site
 * running locally (npm run dev:web) and Playwright with its Chromium installed (for example
 * npm i -g playwright && npx playwright install chromium):
 *
 *   NODE_PATH="$(npm root -g)" node tools/make-space-stills.mjs [http://localhost:4321]
 *
 * Bump the folder version (v2 → v3, in Journey.astro, space-scene.ts and this file) when the
 * images or maps change, because /space/* is cached for a year.
 */
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const { chromium } = createRequire(import.meta.url)('playwright'); // resolved through NODE_PATH, so it need not be a project dependency
const site = process.argv[2] || 'http://localhost:4321';
const out = fileURLToPath(new URL('../apps/web/public/space/v2/', import.meta.url));
// [name, CSS width, CSS height, pixel ratio, saved widths]
const SHOTS = [
  ['wide', 1280, 720, 2, [2560, 1280]],
  ['tall', 720, 1560, 2, [1440, 720]],
];

const browser = await chromium.launch({ args: ['--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
for (const [name, w, h, dpr, widths] of SHOTS) {
  const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: dpr });
  await page.goto(`${site}/?space-stills`, { waitUntil: 'load' });
  await page.waitForFunction(() => window.__space, null, { timeout: 60000 });
  await page.evaluate(() => window.__space.sharp);
  const images = await page.evaluate(async (widths) => {
    window.__space.setProgress(0, true);
    const src = document.querySelector('.journey-canvas');
    return widths.map((width) => {
      const c = document.createElement('canvas');
      c.width = width;
      c.height = Math.round((src.height * width) / src.width);
      const g = c.getContext('2d');
      g.imageSmoothingQuality = 'high';
      g.drawImage(src, 0, 0, c.width, c.height);
      return [width, c.toDataURL('image/webp', 0.86)];
    });
  }, widths);
  for (const [width, url] of images) {
    const file = `${out}still-${name}-${width}.webp`;
    writeFileSync(file, Buffer.from(url.split(',')[1], 'base64'));
    console.log(file);
  }
  await page.close();
}
await browser.close();
