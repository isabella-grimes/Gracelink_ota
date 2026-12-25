/**
 * Request / deep-link template engine.
 *
 * Syntax:  {name}            variable
 *          {name|filter}     with filters, e.g. {depart_date|date:YYMMDD} {origin|lower} {deeplink|urlencode}
 *          {secret:api_key}  reference to an encrypted connector secret (server-side only)
 *
 * Templates are validated before saving: only known variables, known filters and declared
 * secrets are accepted. Rendering never evaluates code.
 */

import type { SearchQuery } from './schema';

export const QUERY_VARIABLES = [
  'origin', 'destination', 'depart_date', 'return_date', 'adults', 'children', 'infants', 'passengers',
  'cabin', 'currency', 'locale', 'country', 'rooms', 'check_in', 'check_out', 'location', 'trip_type',
  'one_way', 'nights', 'occupancies',
] as const;

/** Variables whose value is JSON built by GraceLink itself, so they may be inserted raw into a JSON body. */
export const JSON_VARIABLES = ['occupancies'] as const;

export const RUNTIME_VARIABLES = ['timestamp', 'timestamp_ms', 'nonce', 'uuid', 'page', 'page_size', 'offset', 'cursor', 'search_id', 'marker', 'affiliate_id', 'request_method', 'request_path', 'request_body'] as const;

export const FILTERS = ['upper', 'lower', 'urlencode', 'json', 'date', 'default', 'trim', 'int', 'base64', 'raw'] as const;

export type TemplateVars = Record<string, string | number | boolean | undefined | null>;

export interface TemplateToken {
  raw: string;
  name: string;
  secret?: string;
  filters: { name: string; arg?: string }[];
}

const TOKEN_RE = /\{([a-zA-Z_][a-zA-Z0-9_.]*(?::[a-zA-Z0-9_]+)?(?:\|[a-zA-Z_][a-zA-Z0-9_]*(?::[^}|]*)?)*)\}/g;

export function parseTokens(template: string): TemplateToken[] {
  const out: TemplateToken[] = [];
  // a fresh regex: matchAll copies lastIndex, which a failed render could have left behind
  for (const m of template.matchAll(new RegExp(TOKEN_RE.source, 'g'))) out.push(parseToken(m[0], m[1]));
  return out;
}

function parseToken(raw: string, inner: string): TemplateToken {
  const [head, ...filterParts] = inner.split('|');
  const filters = filterParts.map((f) => {
    const i = f.indexOf(':');
    return i === -1 ? { name: f } : { name: f.slice(0, i), arg: f.slice(i + 1) };
  });
  if (head.startsWith('secret:')) return { raw, name: head, secret: head.slice(7), filters };
  return { raw, name: head, filters };
}

export interface ValidateOptions {
  allowedVars: readonly string[];
  /** declared secret names on this connector; undefined = secrets not allowed in this template */
  secrets?: readonly string[];
  allowPrefixes?: string[]; // e.g. "item." for deep-link templates that reference raw item fields
}

export function validateTemplate(template: string, opts: ValidateOptions): string[] {
  const errors: string[] = [];
  if (template.length > 20000) errors.push('Template is too long (max 20000 characters)');
  // detect unbalanced / unknown brace tokens that look like variables
  const loose = template.match(/\{[^{}\s"]{1,80}\}/g) || [];
  for (const l of loose) {
    if (!new RegExp(`^${TOKEN_RE.source}$`).test(l)) errors.push(`Malformed placeholder ${l}`);
  }
  for (const t of parseTokens(template)) {
    if (t.secret !== undefined) {
      if (!opts.secrets) errors.push(`Secrets are not allowed here (${t.raw})`);
      else if (!opts.secrets.includes(t.secret)) errors.push(`Unknown secret "${t.secret}" in ${t.raw}; declare it first`);
    } else if (!opts.allowedVars.includes(t.name) && !(opts.allowPrefixes || []).some((p) => t.name.startsWith(p))) {
      errors.push(`Unknown variable "${t.name}" in ${t.raw}`);
    }
    for (const f of t.filters) {
      if (!(FILTERS as readonly string[]).includes(f.name)) errors.push(`Unknown filter "${f.name}" in ${t.raw}`);
      if (f.name === 'date' && !f.arg) errors.push(`date filter needs a format, e.g. {depart_date|date:YYYYMMDD}`);
      if (f.name === 'raw' && !(JSON_VARIABLES as readonly string[]).includes(t.name)) errors.push(`The raw filter only works with ${JSON_VARIABLES.join(', ')} (in ${t.raw})`);
    }
  }
  return errors;
}

function applyFilters(value: unknown, filters: TemplateToken['filters']): string {
  let v: unknown = value;
  for (const f of filters) {
    switch (f.name) {
      case 'default':
        if (v === undefined || v === null || v === '') v = f.arg ?? '';
        break;
      case 'upper': v = String(v ?? '').toUpperCase(); break;
      case 'lower': v = String(v ?? '').toLowerCase(); break;
      case 'trim': v = String(v ?? '').trim(); break;
      case 'int': v = String(parseInt(String(v ?? '0'), 10) || 0); break;
      case 'urlencode': v = encodeURIComponent(String(v ?? '')); break;
      case 'json': v = JSON.stringify(v ?? null); break;
      case 'base64': v = btoa(unescape(encodeURIComponent(String(v ?? '')))); break;
      case 'date': v = formatDate(String(v ?? ''), f.arg || 'YYYY-MM-DD'); break;
    }
  }
  return v === undefined || v === null ? '' : String(v);
}

/** Format a YYYY-MM-DD (or ISO datetime) string. Tokens: YYYY YY MM DD. */
export function formatDate(input: string, fmt: string): string {
  const m = input.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return input;
  const [, y, mo, d] = m;
  return fmt.replace('YYYY', y).replace('YY', y.slice(2)).replace('MM', mo).replace('DD', d);
}

export type EscapeMode = 'none' | 'url' | 'json-string' | 'xml';

function escapeValue(s: string, mode: EscapeMode): string {
  switch (mode) {
    case 'url': return encodeURIComponent(s);
    case 'json-string': return JSON.stringify(s).slice(1, -1);
    case 'xml': return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
    default: return s;
  }
}

function lookup(vars: TemplateVars, secrets: Record<string, string>, t: TemplateToken): unknown {
  if (t.secret !== undefined) {
    if (!(t.secret in secrets)) throw new TemplateError(`Secret "${t.secret}" has no value saved`);
    return secrets[t.secret];
  }
  return vars[t.name];
}

export class TemplateError extends Error {}

/** Render a plain-text template (URL paths, headers, string-to-sign). */
export function render(template: string, vars: TemplateVars, secrets: Record<string, string> = {}, mode: EscapeMode = 'none'): string {
  return template.replace(TOKEN_RE, (raw, inner) => {
    const t = parseToken(raw, inner);
    const urlEncodedByFilter = t.filters.some((f) => f.name === 'urlencode');
    const val = applyFilters(lookup(vars, secrets, t), t.filters);
    return urlEncodedByFilter && mode === 'url' ? val : escapeValue(val, mode);
  });
}

/**
 * Render a JSON body template. Placeholders inside string literals are JSON-escaped;
 * placeholders outside strings are emitted as JSON values (numbers stay numbers).
 * The result must parse as JSON.
 */
export function renderJson(template: string, vars: TemplateVars, secrets: Record<string, string> = {}): string {
  let out = '';
  let inString = false;
  let i = 0;
  while (i < template.length) {
    const ch = template[i];
    if (ch === '"' && template[i - 1] !== '\\') {
      inString = !inString;
      out += ch;
      i++;
      continue;
    }
    if (ch === '{') {
      const re = new RegExp(TOKEN_RE.source, 'g');
      re.lastIndex = i;
      const m = re.exec(template);
      if (m && m.index === i) {
        const t = parseToken(m[0], m[1]);
        const rawVal = lookup(vars, secrets, t);
        const val = applyFilters(rawVal, t.filters);
        if (inString) out += escapeValue(val, 'json-string');
        else if (t.filters.some((f) => f.name === 'json')) out += val;
        else if (t.filters.some((f) => f.name === 'raw')) {
          // only JSON that GraceLink builds itself; never traveller input
          if (!(JSON_VARIABLES as readonly string[]).includes(t.name)) throw new TemplateError(`The raw filter only works with ${JSON_VARIABLES.join(', ')}`);
          out += val || 'null';
        }
        else if (typeof rawVal === 'number' || typeof rawVal === 'boolean' || (val !== '' && /^-?\d+(\.\d+)?$/.test(val) && t.filters.every((f) => f.name !== 'upper'))) out += val;
        else if (rawVal === undefined || rawVal === null || val === '') out += 'null';
        else out += JSON.stringify(val);
        i += m[0].length;
        continue;
      }
    }
    out += ch;
    i++;
  }
  JSON.parse(out); // throws if the template produced invalid JSON
  return out;
}

/**
 * Guests per room as [{"adults":2},{"adults":1}]: adults spread as evenly as possible over the
 * rooms unless the traveller provided an explicit allocation.
 */
export function occupancies(q: SearchQuery): { adults: number; children?: number[] }[] {
  if (q.roomGuests?.length) return q.roomGuests.map(({ adults, children }) => children.length ? { adults, children } : { adults });
  const adults = Math.max(1, q.adults || 1);
  const rooms = Math.max(1, Math.min(q.rooms ?? 1, adults));
  return Array.from({ length: rooms }, (_, i) => ({ adults: Math.floor(adults / rooms) + (i < adults % rooms ? 1 : 0) }));
}

/** Template variables derived from a search query. */
export function queryToVars(q: SearchQuery): TemplateVars {
  const nights = q.departDate && q.returnDate ? Math.max(0, Math.round((Date.parse(q.returnDate) - Date.parse(q.departDate)) / 86400000)) : undefined;
  return {
    origin: q.origin,
    destination: q.destination,
    depart_date: q.departDate,
    return_date: q.returnDate,
    check_in: q.departDate,
    check_out: q.returnDate,
    adults: q.adults,
    children: q.children,
    infants: q.infants,
    passengers: q.adults + q.children + q.infants,
    cabin: q.cabin || 'economy',
    currency: q.currency,
    locale: q.locale,
    country: q.country,
    rooms: q.rooms ?? 1,
    location: q.location ?? q.destination,
    trip_type: q.tripType ?? (q.returnDate ? 'round' : 'oneway'),
    one_way: q.returnDate ? 'false' : 'true',
    nights,
    occupancies: JSON.stringify(occupancies(q)),
  };
}

export function runtimeVars(): TemplateVars {
  const now = Date.now();
  return {
    timestamp: Math.floor(now / 1000),
    timestamp_ms: now,
    nonce: randomHex(16),
    uuid: crypto.randomUUID(),
  };
}

export function randomHex(bytes: number): string {
  const a = new Uint8Array(bytes);
  crypto.getRandomValues(a);
  return [...a].map((b) => b.toString(16).padStart(2, '0')).join('');
}
