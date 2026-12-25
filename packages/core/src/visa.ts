/**
 * KSA visa services (exit/re-entry, final exit, status inquiry) handled by the GraceLink team.
 *
 * The traveller picks a service and fills a short form on the site; the request is logged and
 * handed to the team on WhatsApp with a reference code, like GraceLink's own flight fares.
 *
 * Visa status checks can also run instantly through Tamreer, the API of Muqeem's Visa Validity
 * Portal (see tamreer.ts). Issuing, extending or cancelling visas stays with the team: those are
 * Muqeem operations for the sponsoring establishment, not part of Tamreer.
 */
import * as z from 'zod';
import { TamreerSettingsSchema } from './tamreer';
import { DEFAULT_GENERAL_SERVICES, GeneralServiceSchema, GlobalVisaSetupSchema } from './global-visa';

const localized = (max = 300) => z.object({ en: z.string().max(max).default(''), ar: z.string().max(max).default('') });

export const VisaServiceSchema = z.object({
  id: z.string().regex(/^[a-z0-9_-]{1,40}$/, 'Use lowercase letters, digits, - or _'),
  active: z.boolean().default(true),
  name: localized(120),
  description: localized(500).default({ en: '', ar: '' }),
  /** shown as written, e.g. "Fees confirmed by our team"; GraceLink sets its own fees */
  price_note: localized(120).default({ en: '', ar: '' }),
  /** ask for the visa duration (exit/re-entry) */
  ask_duration: z.boolean().default(false),
});
export type VisaService = z.infer<typeof VisaServiceSchema>;

export const VisaSetupSchema = z.object({
  enabled: z.boolean().default(false),
  /** WhatsApp number that receives requests; empty = the contact WhatsApp number */
  whatsapp: z.union([z.string().regex(/^\+?[0-9 ()-]{6,24}$/), z.literal('')]).default(''),
  /** Muqeem's public Visa Validity Portal, linked for travellers who want to check themselves */
  officialCheckUrl: z.union([z.string().url().max(300).refine((u) => u.startsWith('https://'), 'Must be an https link'), z.literal('')]).default('https://vv.muqeem.sa/'),
  services: z.array(VisaServiceSchema).max(30).default([]),
  /** instant checks through Tamreer (Muqeem's Visa Validity Portal API); see tamreer.ts */
  tamreer: TamreerSettingsSchema.prefault({}),
  /** visas for any country, and the services behind the General services button (global-visa.ts) */
  global: GlobalVisaSetupSchema.prefault({}),
  general: z.array(GeneralServiceSchema).max(30).prefault(DEFAULT_GENERAL_SERVICES),
});
export type VisaSetup = z.infer<typeof VisaSetupSchema>;

export const DEFAULT_VISA_SERVICES: VisaService[] = [
  { id: 'exit_reentry_single', active: true, ask_duration: true, name: { en: 'Exit/re-entry visa (single)', ar: 'تأشيرة خروج وعودة (مفردة)' }, description: { en: 'One trip out of the Kingdom and back.', ar: 'رحلة واحدة خارج المملكة والعودة إليها.' }, price_note: { en: '', ar: '' } },
  { id: 'exit_reentry_multiple', active: true, ask_duration: true, name: { en: 'Exit/re-entry visa (multiple)', ar: 'تأشيرة خروج وعودة (متعددة)' }, description: { en: 'Several trips during the visa period.', ar: 'عدة رحلات خلال مدة التأشيرة.' }, price_note: { en: '', ar: '' } },
  { id: 'extend_exit_reentry', active: true, ask_duration: true, name: { en: 'Extend an exit/re-entry visa', ar: 'تمديد تأشيرة الخروج والعودة' }, description: { en: 'More time on a visa already issued.', ar: 'مدة إضافية لتأشيرة صادرة.' }, price_note: { en: '', ar: '' } },
  { id: 'final_exit', active: true, ask_duration: false, name: { en: 'Final exit visa', ar: 'تأشيرة خروج نهائي' }, description: { en: 'Leaving the Kingdom for good.', ar: 'مغادرة المملكة نهائياً.' }, price_note: { en: '', ar: '' } },
  { id: 'visa_status', active: true, ask_duration: false, name: { en: 'Visa status inquiry', ar: 'الاستعلام عن حالة التأشيرة' }, description: { en: 'Our team checks the status of an existing visa with you.', ar: 'يتحقق فريقنا معك من حالة تأشيرة قائمة.' }, price_note: { en: '', ar: '' } },
];

/** What the public site needs: no WhatsApp number, active services only. */
export function publicVisaInfo(cfg: VisaSetup, checkReady = false) {
  if (!cfg.enabled) return { enabled: false, services: [], officialCheckUrl: cfg.officialCheckUrl || null, check: null };
  const t = cfg.tamreer;
  return {
    enabled: true,
    officialCheckUrl: cfg.officialCheckUrl || null,
    /** instant visa check on the site (Tamreer), when switched on and its keys are saved */
    check: checkReady && t.enabled && t.publicCheck ? { followUpService: cfg.services.some((s) => s.active && s.id === t.followUpService) ? t.followUpService : null } : null,
    services: cfg.services.filter((s) => s.active).map(({ id, name, description, price_note, ask_duration }) => ({ id, name, description, price_note, ask_duration })),
  };
}

/** A traveller's request, as sent by the form. */
export const VisaRequestSchema = z.object({
  service: z.string().regex(/^[a-z0-9_-]{1,40}$/),
  name: z.string().trim().min(2, 'Enter your full name').max(100),
  phone: z.string().trim().regex(/^\+?[0-9 ()-]{7,20}$/, 'Enter a phone number'),
  /** iqama (resident ID): 10 digits starting with 2; optional, never stored in full */
  iqama: z.union([z.string().trim().regex(/^2\d{9}$/, 'An iqama number has 10 digits and starts with 2'), z.literal('')]).default(''),
  nationality: z.string().trim().max(60).default(''),
  /** months; only for services that ask for it */
  duration_months: z.number().int().min(1).max(24).nullable().default(null),
  travel_date: z.union([z.string().regex(/^\d{4}-\d{2}-\d{2}$/), z.literal('')]).default(''),
  notes: z.string().trim().max(500).default(''),
  locale: z.enum(['en', 'ar']).default('en'),
  consent: z.literal(true, 'Please agree so our team can contact you'),
  /** honeypot: real people leave it empty */
  website: z.string().max(0).optional(),
});
export type VisaRequest = z.infer<typeof VisaRequestSchema>;

export const maskIqama = (iqama: string) => (iqama ? '••••••' + iqama.slice(-4) : '');

const L = {
  en: { hello: 'Hello GraceLink Travel, I would like help with a visa:', service: 'Service', name: 'Name', phone: 'Phone', iqama: 'Iqama', nationality: 'Nationality', duration: 'Duration', months: 'month(s)', date: 'Travel date', notes: 'Notes', ref: 'Reference' },
  ar: { hello: 'مرحباً جريس لينك للسفر، أحتاج مساعدة في تأشيرة:', service: 'الخدمة', name: 'الاسم', phone: 'الجوال', iqama: 'رقم الإقامة', nationality: 'الجنسية', duration: 'المدة', months: 'شهر', date: 'تاريخ السفر', notes: 'ملاحظات', ref: 'رقم المرجع' },
};

/** The pre-filled WhatsApp message. The traveller reviews it and presses send. */
export function visaMessage(service: VisaService, r: VisaRequest, reference: string): string {
  const t = L[r.locale];
  return [
    t.hello,
    `${t.service}: ${service.name[r.locale] || service.name.en}`,
    `${t.name}: ${r.name}`,
    `${t.phone}: ${r.phone}`,
    r.iqama ? `${t.iqama}: ${r.iqama}` : '',
    r.nationality ? `${t.nationality}: ${r.nationality}` : '',
    service.ask_duration && r.duration_months ? `${t.duration}: ${r.duration_months} ${t.months}` : '',
    r.travel_date ? `${t.date}: ${r.travel_date}` : '',
    r.notes ? `${t.notes}: ${r.notes}` : '',
    `${t.ref}: ${reference}`,
  ].filter(Boolean).join('\n');
}
