/**
 * Global visas and general services, both handled by the GraceLink team.
 *
 * Global visas: the traveller says which passport they hold and where they are going, gives the
 * travellers' details in a few steps, and the application is stored and handed to the team on
 * WhatsApp with a reference code. Which visas are offered, with their prices and processing times, is
 * up to the team (Admin → Visa & services → Global visas): nothing about them is built in, because
 * entry rules and fees change and differ by passport. Without an entry for a destination the
 * traveller picks the purpose of the trip and the team replies with the requirements.
 *
 * General services: a list the team keeps; each opens the KSA residents' page, a request form or a link.
 */
import * as z from 'zod';
import { countryName, isCountry } from './countries';

const localized = (max = 300) => z.object({ en: z.string().max(max).default(''), ar: z.string().max(max).default('') });
const none = { en: '', ar: '' };
const Id = z.string().regex(/^[a-z0-9_-]{1,40}$/, 'Use lowercase letters, digits, - or _');
const Country = z.string().trim().toUpperCase().refine(isCountry, 'Use a two-letter country code, e.g. FR');
const isDate = (s: string) => { const d = new Date(s + 'T00:00:00Z'); return /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s; };
const Day = z.string().refine(isDate, 'Enter a date');

export const VISA_PURPOSES = ['tourist', 'business', 'family', 'transit', 'umrah', 'study', 'other'] as const;
export type VisaPurpose = (typeof VISA_PURPOSES)[number];
export const MAX_VISA_TRAVELLERS = 9;

export const GlobalVisaProductSchema = z.object({
  id: Id,
  active: z.boolean().default(true),
  destination: Country,
  purpose: z.enum(VISA_PURPOSES).default('tourist'),
  /** passports it is offered to; empty = all */
  nationalities: z.array(Country).max(260).default([]),
  name: localized(120),
  description: localized(500).default(none),
  /** all shown as written: GraceLink sets its own fees and promises */
  price_note: localized(120).default(none),
  processing: localized(120).default(none),
  stay: localized(120).default(none),
  documents: localized(1500).default(none),
});
export type GlobalVisaProduct = z.infer<typeof GlobalVisaProductSchema>;

export const GlobalVisaSetupSchema = z.object({
  enabled: z.boolean().default(true),
  products: z.array(GlobalVisaProductSchema).max(400).default([]),
  /** travellers' birth dates and passport expiry dates are erased this many days after the trip */
  retentionDays: z.number().int().min(1).max(730).default(60),
});
export type GlobalVisaSetup = z.infer<typeof GlobalVisaSetupSchema>;

export const GeneralServiceSchema = z.object({
  id: Id,
  active: z.boolean().default(true),
  name: localized(120),
  description: localized(500).default(none),
  price_note: localized(120).default(none),
  /** the KSA residents' page, a short request form, or a link */
  opens: z.enum(['ksa_residents', 'request', 'link']).default('request'),
  link: z.union([z.string().max(300).regex(/^(https:\/\/[^\s\\]+|\/(?![/\\])[^\s\\]*)$/, 'Use an https link, or a path on this site such as /visa/'), z.literal('')]).default(''),
});
export type GeneralService = z.infer<typeof GeneralServiceSchema>;

export const DEFAULT_GENERAL_SERVICES: GeneralService[] = [
  { id: 'ksa_residents', active: true, opens: 'ksa_residents', link: '', price_note: none, name: { en: 'Services for KSA residents', ar: 'خدمات المقيمين في المملكة' }, description: { en: 'Exit/re-entry visas, extensions, final exit and visa status.', ar: 'تأشيرات الخروج والعودة وتمديدها والخروج النهائي وحالة التأشيرة.' } },
];

/** What the public site needs. `canSend`: a WhatsApp number to send requests to is set. */
export function publicGlobalVisa(g: GlobalVisaSetup, canSend: boolean) {
  const enabled = g.enabled && canSend;
  return { enabled, products: enabled ? g.products.filter((p) => p.active).map(({ active: _, ...p }) => p) : [] };
}
export function publicGeneralServices(list: GeneralService[], canSend: boolean) {
  return list.filter((s) => s.active && (s.opens !== 'request' || canSend) && (s.opens !== 'link' || s.link)).map(({ active: _, ...s }) => s);
}
export const offeredTo = (p: { destination: string; nationalities: string[] }, passport: string, destination: string) =>
  p.destination === destination && (!p.nationalities.length || p.nationalities.includes(passport));

const Contact = {
  name: z.string().trim().min(2, 'Enter your full name').max(100),
  phone: z.string().trim().regex(/^\+?[0-9 ()-]{7,20}$/, 'Enter a phone number'),
  notes: z.string().trim().max(500).default(''),
  locale: z.enum(['en', 'ar']).default('en'),
  consent: z.literal(true, 'Please agree so our team can contact you'),
  /** honeypot: real people leave it empty */
  website: z.string().max(0).optional(),
};

export const VisaTravellerSchema = z.object({
  given_name: z.string().trim().min(1, 'Enter the first name').max(80),
  family_name: z.string().trim().max(80).default(''),
  born_on: Day,
  passport_expiry: Day,
});
export type VisaTraveller = z.infer<typeof VisaTravellerSchema>;

export const GlobalVisaRequestSchema = z.object({
  ...Contact,
  email: z.union([z.string().trim().email('Enter an email address').max(200), z.literal('')]).default(''),
  passport: Country,
  destination: Country,
  purpose: z.enum(VISA_PURPOSES),
  product: z.union([Id, z.literal('')]).default(''),
  arrival: Day,
  departure: z.union([Day, z.literal('')]).default(''),
  travellers: z.array(VisaTravellerSchema).min(1).max(MAX_VISA_TRAVELLERS),
}).superRefine((v, ctx) => {
  const bad = (path: (string | number)[], message: string) => ctx.addIssue({ code: 'custom', path, message });
  if (v.passport === v.destination) bad(['destination'], 'Choose a country other than your passport\'s');
  if (v.departure && v.departure < v.arrival) bad(['departure'], 'The departure date is before the arrival date');
  v.travellers.forEach((t, i) => {
    if (t.born_on >= v.arrival || t.born_on < '1900-01-01') bad(['travellers', i, 'born_on'], 'Check the date of birth');
    if (t.passport_expiry <= v.arrival) bad(['travellers', i, 'passport_expiry'], 'This passport expires before the trip');
  });
});
export type GlobalVisaRequest = z.infer<typeof GlobalVisaRequestSchema>;

export const ServiceRequestSchema = z.object({ ...Contact, service: Id });
export type ServiceRequest = z.infer<typeof ServiceRequestSchema>;

export const PURPOSE_NAMES: Record<VisaPurpose, { en: string; ar: string }> = {
  tourist: { en: 'Tourism', ar: 'سياحة' }, business: { en: 'Business', ar: 'أعمال' }, family: { en: 'Visiting family or friends', ar: 'زيارة الأهل أو الأصدقاء' },
  transit: { en: 'Transit', ar: 'عبور' }, umrah: { en: 'Umrah', ar: 'عمرة' }, study: { en: 'Study', ar: 'دراسة' }, other: { en: 'Something else', ar: 'غرض آخر' },
};

const L = {
  en: { visa: 'Hello GraceLink Travel, I would like to apply for a visa:', service: 'Hello GraceLink Travel, I would like help with a service:', what: 'Service', to: 'Destination', passport: 'Passport', type: 'Visa', dates: 'Dates', people: 'Travellers', name: 'Name', phone: 'Phone', email: 'Email', notes: 'Notes', ref: 'Reference' },
  ar: { visa: 'مرحباً جريس لينك للسفر، أرغب في التقديم على تأشيرة:', service: 'مرحباً جريس لينك للسفر، أحتاج مساعدة في خدمة:', what: 'الخدمة', to: 'الوجهة', passport: 'جواز السفر', type: 'التأشيرة', dates: 'التواريخ', people: 'المسافرون', name: 'الاسم', phone: 'الجوال', email: 'البريد الإلكتروني', notes: 'ملاحظات', ref: 'رقم المرجع' },
};

/** The pre-filled WhatsApp message. Birth and passport dates stay out of it: the team sees them in the admin panel. */
export function globalVisaMessage(r: GlobalVisaRequest, product: GlobalVisaProduct | undefined, reference: string): string {
  const t = L[r.locale];
  return [
    t.visa,
    `${t.to}: ${countryName(r.destination, r.locale)}`,
    `${t.passport}: ${countryName(r.passport, r.locale)}`,
    `${t.type}: ${product ? product.name[r.locale] || product.name.en : PURPOSE_NAMES[r.purpose][r.locale]}`,
    `${t.dates}: ${r.arrival}${r.departure ? ` / ${r.departure}` : ''}`,
    `${t.people} (${r.travellers.length}): ${r.travellers.map((p) => `${p.given_name} ${p.family_name}`.trim()).join(', ')}`,
    `${t.name}: ${r.name}`, `${t.phone}: ${r.phone}`, r.email ? `${t.email}: ${r.email}` : '',
    r.notes ? `${t.notes}: ${r.notes}` : '', `${t.ref}: ${reference}`,
  ].filter(Boolean).join('\n');
}
export function serviceMessage(service: GeneralService, r: ServiceRequest, reference: string): string {
  const t = L[r.locale];
  return [t.service, `${t.what}: ${service.name[r.locale] || service.name.en}`, `${t.name}: ${r.name}`, `${t.phone}: ${r.phone}`, r.notes ? `${t.notes}: ${r.notes}` : '', `${t.ref}: ${reference}`].filter(Boolean).join('\n');
}
