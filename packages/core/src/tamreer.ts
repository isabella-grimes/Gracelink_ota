/**
 * Tamreer (Muqeem Visa Validity Portal) visa checks, from "Tamreer REST Services – Integration
 * Guide" v1.2 (2026-11-18), downloaded from vv.muqeem.sa → Direct Integration (API).
 *
 *   POST {host}/v1/integration/authenticate   {appId, appKey} → {id_token, expiresIn (ms)}
 *   POST {host}/v1/integration/er/check       exit/re-entry visa of a resident (Bearer token)
 *   POST {host}/v1/integration/visit/check    visit visa of a visitor (Bearer token)
 *
 * Hosts: production https://vv.muqeem.sa/api, testing (mocked data) https://vv.muqeem.sa/api/test.
 * `permittedToEnter` is the only field the guide says to use to decide whether a person may
 * enter Saudi Arabia.
 *
 * Unconfirmed: the guide lists the authenticate path on both hosts, but an unauthenticated probe
 * showed only the production one answering as a public sign-in (the test one asked for a token).
 * So by default test checks sign in on the production host; the admin can switch that.
 */
import * as z from 'zod';

export const TAMREER_HOSTS = {
  production: 'https://vv.muqeem.sa/api',
  test: 'https://vv.muqeem.sa/api/test',
} as const;

export const TAMREER_PATHS = {
  authenticate: '/v1/integration/authenticate',
  er: '/v1/integration/er/check',
  visit: '/v1/integration/visit/check',
} as const;

export const TamreerSettingsSchema = z.object({
  /** run checks at all (staff checks in the admin panel) */
  enabled: z.boolean().default(false),
  environment: z.enum(['test', 'production']).default('test'),
  /** where a test-environment check signs in; see the note at the top of this file */
  testSignIn: z.enum(['production', 'test']).default('production'),
  /** let site visitors run checks themselves on the visa page; each check is billed by Tamreer */
  publicCheck: z.boolean().default(false),
  /** a visitor's result shows every detail of the visa and comes with a PDF report; off: only the decision, status, type and dates */
  publicReport: z.boolean().default(true),
  /** all checks (site + staff) per UTC day; protects the prepaid balance */
  dailyLimit: z.number().int().min(1).max(100_000).default(200),
  /** checks one visitor may run per hour on the site */
  perVisitorPerHour: z.number().int().min(1).max(50).default(5),
  /** service id (from the visa services list) offered after a check, to ask the team for help */
  followUpService: z.string().max(40).default('extend_exit_reentry'),
});
export type TamreerSettings = z.infer<typeof TamreerSettingsSchema>;

export function tamreerUrls(s: Pick<TamreerSettings, 'environment' | 'testSignIn'>) {
  const host = TAMREER_HOSTS[s.environment];
  const authHost = s.environment === 'test' ? TAMREER_HOSTS[s.testSignIn] : host;
  return { authenticate: authHost + TAMREER_PATHS.authenticate, er: host + TAMREER_PATHS.er, visit: host + TAMREER_PATHS.visit };
}

// ---------------- inputs ----------------

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use the format YYYY-MM-DD');
export const IQAMA_RE = /^2\d{9}$/;
const VISA_NO_RE = /^\d{5,10}$/;
const BORDER_RE = /^[345]\d{9}$/;
const PASSPORT_RE = /^[A-Za-z0-9]{5,20}$/;

export const ER_CROSS_CHECK = ['iqamaNumber', 'visaNumber', 'passportNumber', 'birthDate', 'iqamaExpiryDate', 'visaExpiryDate'] as const;

/** Exit/re-entry: one base number (iqama or visa) plus one different field to match against. */
export const ErCheckSchema = z.object({
  kind: z.literal('er'),
  base: z.enum(['iqamaNumber', 'visaNumber']),
  number: z.string().trim(),
  crossCheckBy: z.enum(ER_CROSS_CHECK),
  crossValue: z.string().trim().max(20),
}).superRefine((v, ctx) => {
  const bad = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: [path], message });
  if (v.base === 'iqamaNumber' && !IQAMA_RE.test(v.number)) bad('number', 'An iqama number has 10 digits and starts with 2');
  if (v.base === 'visaNumber' && !VISA_NO_RE.test(v.number)) bad('number', 'A visa number has 5 to 10 digits');
  if (v.crossCheckBy === v.base) bad('crossCheckBy', 'Choose a different detail to match');
  const c = v.crossValue;
  const ok = v.crossCheckBy === 'iqamaNumber' ? IQAMA_RE.test(c)
    : v.crossCheckBy === 'visaNumber' ? VISA_NO_RE.test(c)
    : v.crossCheckBy === 'passportNumber' ? PASSPORT_RE.test(c)
    : date.safeParse(c).success;
  if (!ok) bad('crossValue', v.crossCheckBy === 'passportNumber' ? 'Enter the passport number (letters and digits)' : /Date$/.test(v.crossCheckBy) ? 'Use the format YYYY-MM-DD' : 'Check the number');
});

/** Visit visa: visa number or border number, plus birth date. */
export const VisitCheckSchema = z.object({
  kind: z.literal('visit'),
  base: z.enum(['visaNumber', 'borderID']),
  number: z.string().trim(),
  birthDate: date,
}).superRefine((v, ctx) => {
  if (v.base === 'visaNumber' && !VISA_NO_RE.test(v.number)) ctx.addIssue({ code: 'custom', path: ['number'], message: 'A visa number has 5 to 10 digits' });
  if (v.base === 'borderID' && !BORDER_RE.test(v.number)) ctx.addIssue({ code: 'custom', path: ['number'], message: 'A border number has 10 digits and starts with 3, 4 or 5' });
});

export const VisaCheckSchema = z.union([ErCheckSchema, VisitCheckSchema]);
export type VisaCheckInput = z.infer<typeof ErCheckSchema> | z.infer<typeof VisitCheckSchema>;

/** Request body as the guide defines it. */
export function tamreerBody(input: VisaCheckInput): Record<string, string> {
  if (input.kind === 'visit') return { birthDate: input.birthDate, [input.base]: input.number };
  const body: Record<string, string> = { crossCheckBy: input.crossCheckBy, [input.base]: input.number };
  const field = input.crossCheckBy;
  body[field] = field === 'passportNumber' ? input.crossValue.toUpperCase() : input.crossValue;
  return body;
}

export const lastFour = (n: string) => (n ? '••••' + n.slice(-4) : '');

// ---------------- responses ----------------

/** The guide's table says expireIn / Id_token, its example expiresIn / id_token: accept both. */
export function parseTamreerToken(json: any): { token: string; expiresInMs: number } | null {
  const token = json?.id_token ?? json?.Id_token ?? json?.idToken;
  const exp = Number(json?.expiresIn ?? json?.expireIn ?? 0);
  if (typeof token !== 'string' || !token) return null;
  return { token, expiresInMs: exp > 0 ? exp : 3_600_000 };
}

const ERROR_TYPES: Record<string, string> = {
  'expired-app-id': 'The Tamreer application has expired. Renew it on vv.muqeem.sa.',
  'unauthorized-app-id': 'Tamreer did not accept the App ID or App Key.',
  'constraint-violation': 'Tamreer rejected the details as invalid.',
  'muqeem-exception': 'Tamreer had an internal error. Try again later.',
};

export interface TamreerError { kind: 'auth' | 'invalid' | 'not_found' | 'unavailable'; message: string; http?: number; code?: string; transactionId?: string }

/** Turn an Elm problem+json (or anything else) into a short, safe error. */
export function tamreerError(status: number, json: any): TamreerError {
  const type = String(json?.type || '').replace(/\s+/g, '');
  const key = Object.keys(ERROR_TYPES).find((k) => type.endsWith('/' + k));
  const message = key ? ERROR_TYPES[key] : status === 401 || status === 403 ? 'Tamreer refused the request (not signed in).' : `Tamreer answered with HTTP ${status}.`;
  const kind = status === 401 || status === 403 || key === 'expired-app-id' || key === 'unauthorized-app-id' ? 'auth' : status === 400 || key === 'constraint-violation' ? 'invalid' : 'unavailable';
  return { kind, message, http: status, code: typeof json?.code === 'string' ? json.code.slice(0, 40) : undefined, transactionId: String(json?.transaction_id ?? json?.transactionId ?? '').slice(0, 60) || undefined };
}

const lbl = (o: any) => ({ en: String(o?.en ?? ''), ar: String(o?.ar ?? ''), code: o?.code == null ? '' : String(o.code) });
const str = (v: unknown) => (v == null ? null : String(v));
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : v != null && v !== '' && Number.isFinite(Number(v)) ? Number(v) : null);

/** Everything the team sees (staff checks in the admin panel). */
export interface TamreerResult {
  kind: 'er' | 'visit';
  found: boolean;
  /** the guide: use only this to decide whether the person may enter Saudi Arabia */
  permittedToEnter: boolean | null;
  message: string | null;
  visaNumber: string | null;
  status: { en: string; ar: string; code: string } | null;
  type: { en: string; ar: string; code: string } | null;
  fullName: string | null;
  passportNumber: string | null;
  // exit/re-entry
  iqamaNumber?: string | null;
  durationDays?: number | null;
  returnBefore?: string | null;
  returnBeforeHijri?: number | null;
  insideKingdom?: boolean | null;
  issueDate?: string | null;
  issueDateHijri?: number | null;
  birthDate?: string | null;
  birthDateHijri?: number | null;
  iqamaExpiry?: string | null;
  iqamaExpiryHijri?: number | null;
  premium?: boolean | null;
  // visit
  entries?: { en: string; ar: string; code: string } | null;
  expiryDate?: string | null;
  residentDaysUsed?: number | null;
  remainingDays?: number | null;
}

export function normalizeTamreer(kind: 'er' | 'visit', json: any): TamreerResult {
  const d = json?.data && typeof json.data === 'object' ? json.data : null;
  const msg = json?.message == null ? null : typeof json.message === 'string' ? json.message : String(json.message?.en ?? json.message?.ar ?? JSON.stringify(json.message)).slice(0, 300);
  const base: TamreerResult = {
    kind,
    found: json?.success === true && !!d,
    permittedToEnter: typeof json?.permittedToEnter === 'boolean' ? json.permittedToEnter : null,
    message: msg,
    visaNumber: str(d?.visaNumber),
    status: d ? lbl(kind === 'er' ? d.status : d.visaStatus) : null,
    type: d ? lbl(kind === 'er' ? d.type : d.visaType) : null,
    fullName: str(d?.fullName),
    passportNumber: str(d?.passportNumber),
  };
  if (!d) return base;
  if (kind === 'er') {
    return { ...base, iqamaNumber: str(d.iqamaNumber), durationDays: num(d.duration), returnBefore: str(d.returnBeforeGre), returnBeforeHijri: num(d.returnBeforeHij), insideKingdom: typeof d.insideKingdom === 'boolean' ? d.insideKingdom : null, issueDate: str(d.issueDateGre), issueDateHijri: num(d.issueDateHij), birthDate: str(d.birthDateGre), birthDateHijri: num(d.birthDateHij), iqamaExpiry: str(d.iqamaExpiryGre), iqamaExpiryHijri: num(d.iqamaExpiryHij), premium: typeof d.premium === 'boolean' ? d.premium : null };
  }
  return { ...base, entries: d.numberOfEntries ? lbl(d.numberOfEntries) : null, issueDate: str(d.visaIssueDateG), expiryDate: str(d.visaExpiryDateG), birthDate: str(d.birthDateG), durationDays: num(d.visaDurationInDays), residentDaysUsed: num(d.residentDaysUsed), remainingDays: num(d.visaRemainingDuration) };
}

/**
 * What a site visitor sees when the full report is switched off (publicReport): the decision, the visa's status,
 * type and dates. No name, passport, birth date, iqama number or iqama expiry.
 */
export function publicTamreerResult(r: TamreerResult) {
  return {
    kind: r.kind,
    found: r.found,
    permittedToEnter: r.permittedToEnter,
    message: r.found ? null : r.message,
    status: r.status,
    type: r.type,
    durationDays: r.durationDays ?? null,
    returnBefore: r.returnBefore ?? null,
    insideKingdom: r.insideKingdom ?? null,
    issueDate: r.issueDate ?? null,
    expiryDate: r.expiryDate ?? null,
    entries: r.entries ?? null,
    remainingDays: r.remainingDays ?? null,
  };
}
