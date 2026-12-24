/**
 * Response mapping: provider payload -> NormalizedOffer[].
 *
 * A mapping has an `itemsPath` (JSONPath or XPath) selecting the result list, and per-field
 * specs. Field paths are relative to the item; "$$..." (JSON) or "/..." (XPath) are absolute
 * from the response root, useful for e.g. a top-level currency.
 */

import * as jp from './jsonpath';
import { NORMALIZED_FIELDS, type Category, type NormalizedOffer } from './schema';

export interface FieldMap {
  path?: string;
  /** constant fallback / value when no path is given */
  default?: string | number | boolean;
  /** string template using item paths: "https://img.example.com/{{$.photo}}.jpg" */
  template?: string;
  transforms?: string[];
}

export interface ResponseMapping {
  format: 'json' | 'xml' | 'auto';
  itemsPath: string;
  fields: Partial<Record<string, FieldMap>>;
  namespaces?: Record<string, string>;
  /** optional path whose presence indicates a provider error message */
  errorPath?: string;
}

export const TRANSFORMS = [
  'number', 'integer', 'string', 'upper', 'lower', 'trim', 'bool', 'first', 'last', 'count',
  'divide:N', 'multiply:N', 'add:N', 'round:N', 'seconds_to_minutes', 'hours_to_minutes', 'iso_duration_to_minutes',
  'min', 'max', 'unix_to_iso', 'unix_ms_to_iso', 'date_only', 'join:SEP', 'prefix:TEXT', 'suffix:TEXT', 'replace:OLD=NEW', 'map:A=B|C=D', 'scale_5_to_10', 'scale_100_to_10',
] as const;

export function validateTransforms(list: string[] = []): string[] {
  const names = TRANSFORMS.map((t) => t.split(':')[0]);
  const errs: string[] = [];
  for (const t of list) {
    const [name, arg] = splitOnce(t, ':');
    if (!names.includes(name)) errs.push(`Unknown transform "${t}"`);
    if (['divide', 'multiply', 'add', 'round'].includes(name) && (arg === undefined || isNaN(Number(arg)))) errs.push(`Transform "${t}" needs a numeric argument`);
    if (name === 'replace' && !/^[^=]+=/.test(arg ?? '')) errs.push(`Transform "${t}" must look like replace:OLD=NEW`);
    if (name === 'divide' && Number(arg) === 0) errs.push('divide:0 is not allowed');
  }
  return errs;
}

function splitOnce(s: string, sep: string): [string, string | undefined] {
  const i = s.indexOf(sep);
  return i === -1 ? [s, undefined] : [s.slice(0, i), s.slice(i + 1)];
}

export function applyTransforms(value: unknown, transforms: string[] = []): unknown {
  let v = value;
  for (const t of transforms) {
    const [name, arg] = splitOnce(t, ':');
    switch (name) {
      case 'number': v = toNum(v); break;
      case 'integer': { const n = toNum(v); v = n === undefined ? undefined : Math.round(n); break; }
      case 'string': v = v == null ? undefined : String(v); break;
      case 'upper': v = v == null ? v : String(v).toUpperCase(); break;
      case 'lower': v = v == null ? v : String(v).toLowerCase(); break;
      case 'trim': v = v == null ? v : String(v).trim(); break;
      case 'bool': v = v === true || v === 'true' || v === 1 || v === '1'; break;
      case 'first': v = Array.isArray(v) ? v[0] : v; break;
      case 'last': v = Array.isArray(v) ? v[v.length - 1] : v; break;
      case 'count': v = Array.isArray(v) ? v.length : v == null ? 0 : 1; break;
      case 'min':
      case 'max': {
        const ns = (Array.isArray(v) ? v : [v]).map(toNum).filter((n): n is number => n !== undefined);
        v = ns.length ? (name === 'min' ? Math.min(...ns) : Math.max(...ns)) : undefined;
        break;
      }
      case 'divide': { const n = toNum(v); v = n === undefined ? undefined : n / Number(arg); break; }
      case 'multiply': { const n = toNum(v); v = n === undefined ? undefined : n * Number(arg); break; }
      case 'add': { const n = toNum(v); v = n === undefined ? undefined : n + Number(arg); break; }
      case 'round': { const n = toNum(v); const p = 10 ** Number(arg || 0); v = n === undefined ? undefined : Math.round(n * p) / p; break; }
      case 'seconds_to_minutes': { const n = toNum(v); v = n === undefined ? undefined : Math.round(n / 60); break; }
      case 'hours_to_minutes': { const n = toNum(v); v = n === undefined ? undefined : Math.round(n * 60); break; }
      case 'iso_duration_to_minutes': v = isoDurationToMinutes(v); break;
      case 'unix_to_iso': { const n = toNum(v); v = n === undefined ? undefined : new Date(n * 1000).toISOString(); break; }
      case 'unix_ms_to_iso': { const n = toNum(v); v = n === undefined ? undefined : new Date(n).toISOString(); break; }
      case 'date_only': v = v == null ? v : String(v).slice(0, 10); break;
      case 'join': v = Array.isArray(v) ? v.join(arg ?? ',') : v; break;
      case 'prefix': v = v == null || v === '' ? v : (arg ?? '') + String(v); break;
      case 'suffix': v = v == null || v === '' ? v : String(v) + (arg ?? ''); break;
      case 'replace': { const [from, to = ''] = splitOnce(arg || '', '='); v = v == null || !from ? v : String(v).split(from).join(to); break; }
      case 'scale_5_to_10': { const n = toNum(v); v = n === undefined ? undefined : n * 2; break; }
      case 'scale_100_to_10': { const n = toNum(v); v = n === undefined ? undefined : n / 10; break; }
      case 'map': {
        const pairs = Object.fromEntries((arg || '').split('|').map((p) => splitOnce(p, '=')).map(([a, b]) => [a, b ?? '']));
        const key = String(v);
        v = key in pairs ? pairs[key] : v;
        break;
      }
    }
  }
  return v;
}

/** An item value as a JSONPath filter literal; values that cannot be written safely match nothing. */
function lookupLiteral(v: unknown): string {
  if (typeof v === 'number' && isFinite(v)) return String(v);
  if (typeof v === 'string' && /^[A-Za-z0-9 _.:\-]{1,100}$/.test(v)) return `'${v}'`;
  return "'__gl_no_match__'";
}

function toNum(v: unknown): number | undefined {
  if (typeof v === 'number') return isFinite(v) ? v : undefined;
  if (typeof v === 'string') {
    const n = Number(v.replace(/[, ]/g, ''));
    return v.trim() !== '' && isFinite(n) ? n : undefined;
  }
  if (Array.isArray(v)) return toNum(v[0]);
  return undefined;
}

export function isoDurationToMinutes(v: unknown): number | undefined {
  if (typeof v !== 'string') return toNum(v);
  const m = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(v.trim());
  if (!m) return undefined;
  return (Number(m[1] || 0) * 1440) + Number(m[2] || 0) * 60 + Number(m[3] || 0) + Math.round(Number(m[4] || 0) / 60);
}

export interface ParsedResponse {
  format: 'json' | 'xml';
  root: unknown; // JSON value or XML Document
  preview: unknown; // JSON (xml converted) for admin display
  /** XML only: finds the nodes, or the value, of an XPath */
  xml?: {
    nodes: (node: Node, path: string, namespaces?: Record<string, string>) => Node[];
    value: (node: Node, path: string, namespaces?: Record<string, string>) => unknown;
  };
}

export interface MapResult {
  offers: Partial<NormalizedOffer>[];
  /** per-field problems seen while mapping (for the admin "Test request" view) */
  warnings: string[];
  providerError?: string;
}

const NUMERIC_FIELDS = new Set(NORMALIZED_FIELDS.filter((f) => f.type === 'number' || f.type === 'integer').map((f) => f.key as string));
const INTEGER_FIELDS = new Set(NORMALIZED_FIELDS.filter((f) => f.type === 'integer').map((f) => f.key as string));

export function mapResponse(parsed: ParsedResponse, mapping: ResponseMapping, maxItems = 500): MapResult {
  const warnings: string[] = [];
  const xml = parsed.xml;
  const root = parsed.root;
  let providerError: string | undefined;
  if (mapping.errorPath) {
    const e = xml ? xml.value(root as Node, mapping.errorPath, mapping.namespaces) : jp.first(root, mapping.errorPath);
    if (e !== undefined && e !== null && e !== '' && e !== false) providerError = typeof e === 'string' ? e : JSON.stringify(e).slice(0, 300);
  }
  let rawItems: unknown[];
  try {
    rawItems = xml ? xml.nodes(root as Node, mapping.itemsPath, mapping.namespaces) : jp.items(root, mapping.itemsPath);
  } catch (e) {
    return { offers: [], warnings: [`itemsPath error: ${(e as Error).message}`], providerError };
  }
  if (rawItems.length === 0) warnings.push(`itemsPath "${mapping.itemsPath}" matched no items`);
  if (rawItems.length > maxItems) { warnings.push(`Truncated ${rawItems.length} items to ${maxItems}`); rawItems = rawItems.slice(0, maxItems); }

  const get = (item: unknown, path: string): unknown => {
    if (xml) return xml.value((path.startsWith('/') ? root : item) as Node, path, mapping.namespaces);
    if (path.startsWith('$$')) {
      // {{relative.path}} inside an absolute path is replaced by that item's value, to look up a
      // related object by ID, e.g. $$.hotels[?(@.id == {{hotelId}})].name
      const abs = '$' + path.slice(2).replace(/\{\{([^}]+)\}\}/g, (_, p) => lookupLiteral(jp.first(item, String(p).trim())));
      return jp.first(root, abs);
    }
    const all = jp.query(item, path);
    return all.length > 1 ? all : all[0];
  };

  const offers: Partial<NormalizedOffer>[] = [];
  rawItems.forEach((item, idx) => {
    const o: Record<string, unknown> = {};
    for (const [field, spec] of Object.entries(mapping.fields)) {
      if (!spec) continue;
      try {
        let v: unknown;
        if (spec.template) {
          v = spec.template.replace(/\{\{([^}]+)\}\}/g, (_, p) => {
            const r = get(item, String(p).trim());
            return r == null ? '' : String(Array.isArray(r) ? r[0] : r);
          });
        } else if (spec.path) v = get(item, spec.path);
        v = applyTransforms(v, spec.transforms);
        if ((v === undefined || v === null || v === '') && spec.default !== undefined) v = spec.default;
        if (v === undefined || v === null || v === '') continue;
        if (NUMERIC_FIELDS.has(field)) {
          const n = toNum(v);
          if (n === undefined) { if (idx < 3) warnings.push(`Item ${idx}: field "${field}" is not numeric (${JSON.stringify(v).slice(0, 40)})`); continue; }
          v = INTEGER_FIELDS.has(field) ? Math.round(n) : n;
        } else if (typeof v === 'object') v = Array.isArray(v) ? v.map(String).join(', ') : JSON.stringify(v);
        else v = String(v);
        o[field] = v;
      } catch (e) {
        if (idx < 3) warnings.push(`Item ${idx}: field "${field}": ${(e as Error).message}`);
      }
    }
    if (typeof o.price !== 'number' || !(o.price as number > 0)) {
      if (idx < 3) warnings.push(`Item ${idx}: skipped, no valid price`);
      return;
    }
    offers.push(o as Partial<NormalizedOffer>);
  });
  return { offers, warnings, providerError };
}

export function validateMapping(m: ResponseMapping, category: Category): string[] {
  const errs: string[] = [];
  if (!m.itemsPath) errs.push('Results list path (itemsPath) is required');
  if (!m.fields.price || (!m.fields.price.path && !m.fields.price.template)) errs.push('A mapping for "price" is required');
  const allowed = new Set(NORMALIZED_FIELDS.filter((f) => f.categories === 'all' || f.categories.includes(category)).map((f) => f.key as string));
  for (const [k, spec] of Object.entries(m.fields)) {
    if (!allowed.has(k)) errs.push(`Field "${k}" is not part of the normalized ${category} schema`);
    if (spec?.transforms) errs.push(...validateTransforms(spec.transforms));
    if (spec?.path && m.format !== 'xml') {
      if (!spec.path.startsWith('$$') && /\{\{/.test(spec.path)) errs.push(`Field "${k}": {{…}} item values only work inside a $$ path`);
      // validate with each {{…}} replaced by a sample literal
      try { jp.compile(spec.path.startsWith('$$') ? '$' + spec.path.slice(2).replace(/\{\{[^}]+\}\}/g, "'x'") : spec.path); } catch (e) { errs.push(`Field "${k}": ${(e as Error).message}`); }
    }
  }
  if (m.format !== 'xml' && m.itemsPath) { try { jp.compile(m.itemsPath); } catch (e) { errs.push(`itemsPath: ${(e as Error).message}`); } }
  return errs;
}
