/**
 * Which texts a page gives its scripts. The texts of the page itself are already in its HTML, so only those that a
 * script writes later need to go to the browser: about a tenth to a third of all.
 *
 * Nobody has to keep a list: the sources say it. Starting at the page's file, this follows the imports to every script
 * of the page and takes each text key that is written there; for a key that is put together while running
 * (`bk.status.${…}`, 'tab.' + …) every text that begins like it; and a key's variants (`.h`, `.t`, `.s`, see
 * scripts/stay.ts). So write keys out in the scripts, at least their beginning: test/page-texts.test.ts checks it.
 */
const SOURCES: Record<string, string> = import.meta.glob(['../scripts/*.ts', '../components/*.astro', '../layouts/*.astro', '../pages/**/*.astro'], { query: '?raw', import: 'default', eager: true });

/** The part of a file that runs in the browser: scripts, and in .astro files the marks that scripts read keys from. */
const browserPart = (file: string) => (file.endsWith('.ts') ? SOURCES[file]
  : [...SOURCES[file].matchAll(/<script[^>]*>([\s\S]*?)<\/script>|data-tc="([^"]+)"/g)].map((m) => m[1] ?? `'${m[2]}'`).join('\n'));

/** The files a file imports, as names in SOURCES. */
function imports(file: string): string[] {
  const dir = file.split('/').slice(0, -1);
  return [...SOURCES[file].matchAll(/(?:from|import)\s*\(?\s*['"](\.[^'"]+)['"]/g)].flatMap(([, to]) => {
    const parts = dir.slice();
    for (const p of to.split('/')) if (p === '..' && parts.length && parts[parts.length - 1] !== '..') parts.pop(); else if (p !== '.') parts.push(p);
    const name = parts.join('/');
    // a file of this folder's parent is named from there: '../lib/../scripts/x' cannot come up, '../scripts/x' can
    return [name, `${name}.ts`].filter((n) => n in SOURCES);
  });
}

/** Every file that belongs to a page, from the page's own file on. */
export function pageFiles(page: string): string[] {
  const seen = new Set<string>();
  const add = (file: string) => { if (!seen.has(file)) { seen.add(file); imports(file).forEach(add); } };
  add(page);
  return [...seen];
}

/** The file of a route ('/ar/flights/[route]' and the like, Astro.routePattern). */
export function pageOf(route: string): string | undefined {
  const at = `../pages${route.replace(/\/$/, '')}`;
  return [`${at}.astro`, `${at}/index.astro`].find((f) => f in SOURCES);
}

/** The keys (or beginnings of keys, ending in *) that a source uses. */
export const keysIn = (source: string): string[] =>
  [...source.matchAll(/['"`]([a-zA-Z]+\.[\w.]*)(['"`]|\$\{)/g)].map((m) => (m[2] === '${' || m[1].endsWith('.') ? `${m[1]}*` : m[1]));

/** The texts for the scripts of a route; all of them for a route this does not know. */
export function textsFor(route: string, all: Record<string, string>): Record<string, string> {
  const page = pageOf(route);
  if (!page) return all;
  const keys = [...new Set(pageFiles(page).flatMap((f) => keysIn(browserPart(f))))];
  return Object.fromEntries(Object.entries(all).filter(([k]) => keys.some((want) => (want.endsWith('*') ? k.startsWith(want.slice(0, -1)) : k === want || k.startsWith(`${want}.`)))));
}

/** Every page of the site (for the test). */
export const allPages = () => Object.keys(SOURCES).filter((f) => f.startsWith('../pages/'));
export const browserSource = (file: string) => browserPart(file);
