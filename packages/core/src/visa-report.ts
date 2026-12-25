/**
 * The report of a visa check: what the result card, the page preview and the PDF show. It is put together once,
 * on the server, so all three always say the same. It holds personal details: it is given to the person who asked
 * and never stored or logged.
 *
 * It is GraceLink's own information report. It must not look like, or call itself, a government document.
 */
import type { TamreerResult } from './tamreer';

export interface Words { en: string; ar: string }
export interface ReportRow { key: string; label: Words; value: Words }
export interface ReportOffice { name: Words; phones: string[] }
export interface VisaReport {
  kind: 'er' | 'visit';
  /** also in the admin's check log, so the team can find the check a customer asks about */
  reference: string;
  title: Words;
  /** what Tamreer says about entering Saudi Arabia; null when it did not say */
  permitted: boolean | null;
  verdict: Words;
  /** when the check was made, in Riyadh time */
  checked: Words;
  /** made with Tamreer's test data */
  test: Words | null;
  rows: ReportRow[];
  notes: Words[];
  offices: ReportOffice[];
  website: string;
}

const same = (v: string): Words => ({ en: v, ar: v });
const text = (v: string | null | undefined) => (v ? same(v) : null);
const yesNo = (v: boolean | null | undefined): Words | null => (v == null ? null : v ? { en: 'Yes', ar: 'نعم' } : { en: 'No', ar: 'لا' });
const days = (n: number | null | undefined): Words | null => (n == null ? null : { en: `${n} ${n === 1 ? 'day' : 'days'}`, ar: `${n} يوم` });
const named = (o: { en: string; ar: string } | null | undefined): Words | null => (o && (o.en || o.ar) ? { en: o.en || o.ar, ar: o.ar || o.en } : null);

/** 14470115 -> 1447-01-15. Anything that is not such a date is shown as it came. */
export function hijriDate(n: number | null | undefined): string | null {
  if (n == null) return null;
  const m = /^(1[3-5]\d\d)(0[1-9]|1[0-2])(0[1-9]|[12]\d|30)$/.exec(String(n));
  return m ? `${m[1]}-${m[2]}-${m[3]}` : String(n);
}

const LABELS = {
  iqama: ['Iqama Number', 'رقم الإقامة'], visa: ['Visa Number', 'رقم التأشيرة'], name: ['Full Name', 'الاسم الكامل'], passport: ['Passport Number', 'رقم الجواز'], duration: ['Duration', 'المدة'],
  returnGre: ['Return Before Gre', 'العودة قبل (ميلادي)'], returnHij: ['Return Before Hij', 'العودة قبل (هجري)'], inside: ['Inside Kingdom', 'داخل المملكة'],
  issueGre: ['Issue Date Gre', 'تاريخ الإصدار (ميلادي)'], issueHij: ['Issue Date Hij', 'تاريخ الإصدار (هجري)'], birthGre: ['Birth Date Gre', 'تاريخ الميلاد (ميلادي)'], birthHij: ['Birth Date Hij', 'تاريخ الميلاد (هجري)'],
  iqamaGre: ['Iqama Expiry Gre', 'انتهاء الإقامة (ميلادي)'], iqamaHij: ['Iqama Expiry Hij', 'انتهاء الإقامة (هجري)'], premium: ['Premium', 'الإقامة المميزة'],
  expiryGre: ['Expiry Date Gre', 'تاريخ الانتهاء (ميلادي)'], entries: ['Entries', 'عدد مرات الدخول'], used: ['Days Used', 'الأيام المستخدمة'], remaining: ['Days Remaining', 'الأيام المتبقية'],
  status: ['Visa Status', 'حالة التأشيرة'], type: ['Visa Type', 'نوع التأشيرة'],
} as const;

function rowsOf(r: TamreerResult): ReportRow[] {
  const row = (key: keyof typeof LABELS, value: Words | null): ReportRow => ({ key, label: { en: LABELS[key][0], ar: LABELS[key][1] }, value: value ?? same('–') });
  const last = [...(named(r.status) ? [row('status', named(r.status))] : []), ...(named(r.type) ? [row('type', named(r.type))] : [])];
  if (r.kind === 'visit') {
    return [
      row('visa', text(r.visaNumber)), row('name', text(r.fullName)), row('passport', text(r.passportNumber)), row('birthGre', text(r.birthDate)), row('issueGre', text(r.issueDate)), row('expiryGre', text(r.expiryDate)),
      row('entries', named(r.entries)), row('duration', days(r.durationDays)), row('used', days(r.residentDaysUsed)), row('remaining', days(r.remainingDays)), ...last,
    ];
  }
  return [
    row('iqama', text(r.iqamaNumber)), row('visa', text(r.visaNumber)), row('name', text(r.fullName)), row('passport', text(r.passportNumber)), row('duration', days(r.durationDays)),
    row('returnGre', text(r.returnBefore)), row('returnHij', text(hijriDate(r.returnBeforeHijri))), row('inside', yesNo(r.insideKingdom)),
    row('issueGre', text(r.issueDate)), row('issueHij', text(hijriDate(r.issueDateHijri))), row('birthGre', text(r.birthDate)), row('birthHij', text(hijriDate(r.birthDateHijri))),
    row('iqamaGre', text(r.iqamaExpiry)), row('iqamaHij', text(hijriDate(r.iqamaExpiryHijri))), row('premium', yesNo(r.premium)), ...last,
  ];
}

function riyadhTime(at: number): Words {
  const f = (locale: string) => new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Riyadh' }).format(at);
  return { en: `${f('en-GB')} (Riyadh time)`, ar: `${f('ar-u-ca-gregory-nu-latn')} (بتوقيت الرياض)` };
}

export function visaReport(r: TamreerResult, o: { reference: string; at: number; test: boolean; offices?: ReportOffice[]; website?: string }): VisaReport {
  return {
    kind: r.kind, reference: o.reference, permitted: r.permittedToEnter,
    title: r.kind === 'er' ? { en: 'Exit/Re-Entry Visa Report', ar: 'تقرير تأشيرة الخروج والعودة' } : { en: 'Visit Visa Report', ar: 'تقرير تأشيرة الزيارة' },
    verdict: r.permittedToEnter === true ? { en: 'Permitted to Enter', ar: 'مسموح بالدخول' } : r.permittedToEnter === false ? { en: 'Not Permitted to Enter', ar: 'غير مسموح بالدخول' } : { en: 'Entry permission not stated', ar: 'لم يُذكر إذن الدخول' },
    checked: riyadhTime(o.at),
    test: o.test ? { en: 'TEST DATA: not a real visa', ar: 'بيانات تجريبية: ليست تأشيرة حقيقية' } : null,
    rows: rowsOf(r),
    notes: [
      { en: 'Details from Tamreer, the visa check service of Muqeem, at the time shown above. They can change: check again before travel.', ar: 'البيانات من خدمة تمرير للتحقق من التأشيرات في مقيم، في الوقت المبين أعلاه. قد تتغير، فتحقق منها مرة أخرى قبل السفر.' },
      { en: 'Information report by GraceLink Travel & Tourism. It is not a visa and not a government document.', ar: 'تقرير معلومات من جريس لينك للسفر والسياحة. ليس تأشيرة ولا وثيقة حكومية.' },
    ],
    offices: (o.offices ?? []).filter((x) => x.phones.length), website: (o.website ?? '').replace(/^https?:\/\//, '').replace(/\/$/, ''),
  };
}
