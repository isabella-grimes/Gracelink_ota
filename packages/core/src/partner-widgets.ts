/**
 * The "Our official partners" section on the home page: what an admin may paste for each partner, and what the site makes of it.
 * Travelpayouts gives either a widget (a <script> tag), a White Label (also a script) or a banner (a link around a picture).
 * Only the addresses are taken out of the pasted code; the code itself is never put on a page.
 */

export type PartnerContent =
  | { kind: 'widget'; script: string }
  | { kind: 'whitelabel'; script: string }
  | { kind: 'banner'; link: string; image: string };

/** Hosts Travelpayouts serves widgets from. Scripts from anywhere else are refused. */
export const WIDGET_HOST = /^(tp\.media|tpwgt\.com|tpwgts\.com|tpembd\.com|tpemd\.com|([a-z0-9-]+\.)?travelpayouts\.com)$/;

const address = (raw: string): URL | null => {
  try {
    const u = new URL(raw.trim().replace(/&amp;/g, '&').replace(/^\/\//, 'https://'));
    return u.protocol === 'https:' && !u.username && !u.password && !u.port ? u : null;
  } catch { return null; }
};

/** The widget script at this address, if it is one of Travelpayouts' own. */
export function widgetScript(raw: string): Extract<PartnerContent, { script: string }> | null {
  const u = address(raw);
  if (!u || !WIDGET_HOST.test(u.hostname)) return null;
  if (u.pathname.startsWith('/wl_web/')) {
    const id = u.searchParams.get('wl_id') || '';
    return /^\d{1,12}$/.test(id) ? { kind: 'whitelabel', script: `https://tpwgts.com/wl_web/main.js?wl_id=${id}` } : null;
  }
  return { kind: 'widget', script: u.toString() };
}

const attr = (code: string, tag: string, name: string) => new RegExp(`<${tag}\\b[^>]*?\\s${name}\\s*=\\s*(["'])(.*?)\\1`, 'is').exec(code)?.[2];

/** Reads pasted partner code; an error says what to do instead. */
export function readPartnerCode(code: string): PartnerContent | { error: string } {
  const src = attr(code, 'script', 'src');
  if (src) return widgetScript(src) ?? { error: 'This script is not from Travelpayouts. Copy the code from its widget page.' };
  const href = attr(code, 'a', 'href'), picture = attr(code, 'img', 'src');
  if (href && picture) {
    const link = address(href), image = address(picture);
    return link && image ? { kind: 'banner', link: link.toString(), image: image.toString() } : { error: 'The link and the picture must both start with https://' };
  }
  if (href) return { error: 'This is only a text link. Copy a banner (with a picture) or a widget.' };
  return widgetScript(code) ?? { error: 'Paste the whole code from Travelpayouts: a widget, a White Label or a banner.' };
}

/** How wide each card of the train is, in pixels (never wider than the screen). */
export const CARD_WIDTHS = { small: 300, medium: 380, large: 640 } as const;
