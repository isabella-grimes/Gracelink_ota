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
/** What the details mean, in plain words. It never decides about entering: only `permitted` does. */
export interface ReportAdvice { tone: 'ok' | 'warn' | 'bad'; text: Words }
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
  advice: ReportAdvice[];
  rows: ReportRow[];
  notes: Words[];
  offices: ReportOffice[];
  website: string;
}

const same = (v: string): Words => ({ en: v, ar: v });
const text = (v: string | null | undefined) => (v ? same(v) : null);
const yesNo = (v: boolean | null | undefined): Words | null => (v == null ? null : v ? { en: 'Yes', ar: 'نعم' } : { en: 'No', ar: 'لا' });
const daysEn = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`;
const daysAr = (n: number) => (n === 1 ? 'يوم واحد' : n === 2 ? 'يومان' : `${n} ${n % 100 >= 3 && n % 100 <= 10 ? 'أيام' : n % 100 >= 11 ? 'يوماً' : 'يوم'}`);
const days = (n: number | null | undefined): Words | null => (n == null ? null : { en: daysEn(n), ar: daysAr(n) });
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

const isDate = (d: string | null | undefined): d is string => !!d && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(d));

const ASK: Words = { en: 'Ask our team before you book or travel.', ar: 'اسأل فريقنا قبل الحجز أو السفر.' };
/** Tamreer's status codes (guide v1.2, VV_ER_VISA_STATUS_CODE and VV_VISIT_VISA_STATUS_CODE). `open`: the visa can still be used. */
const STATUS: Record<'er' | 'visit', Record<string, ReportAdvice & { open?: boolean }>> = {
  er: {
    0: { tone: 'warn', text: { en: 'This visa has already been used. A new one may be needed for another trip.', ar: 'استُخدمت هذه التأشيرة من قبل. قد تلزم تأشيرة جديدة لرحلة أخرى.' } },
    1: { tone: 'bad', text: { en: 'This visa has expired. Ask the employer or sponsor, or our team, what can be done.', ar: 'انتهت هذه التأشيرة. اسأل صاحب العمل أو الكفيل أو فريقنا عما يمكن فعله.' } },
    2: { tone: 'ok', open: true, text: { en: 'This visa is active.', ar: 'هذه التأشيرة سارية.' } },
    3: { tone: 'bad', text: { en: 'This visa was cancelled and cannot be used.', ar: 'أُلغيت هذه التأشيرة ولا يمكن استخدامها.' } },
  },
  visit: {
    1: { tone: 'warn', text: { en: 'This visa has already been used. A new one may be needed for another visit.', ar: 'استُخدمت هذه التأشيرة من قبل. قد تلزم تأشيرة جديدة لزيارة أخرى.' } },
    2: { tone: 'ok', open: true, text: { en: 'This visa has been issued.', ar: 'صدرت هذه التأشيرة.' } },
    3: { tone: 'bad', text: { en: 'This visa was cancelled and cannot be used.', ar: 'أُلغيت هذه التأشيرة ولا يمكن استخدامها.' } },
    4: { tone: 'bad', text: { en: 'This visa was rejected and cannot be used.', ar: 'رُفضت هذه التأشيرة ولا يمكن استخدامها.' } },
  },
};
/** Fewer days than this are shown as a warning. */
const SOON = 14;

/** Keeps a date in its written order inside an Arabic sentence. */
const ltr = (d: string) => `\u2066${d}\u2069`;

function adviceOf(r: TamreerResult, at: number): ReportAdvice[] {
  const today = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'Asia/Riyadh' }).format(at);
  const until = (d: string) => Math.round((Date.parse(d) - Date.parse(today)) / 86400_000);
  const out: ReportAdvice[] = [], allowed = r.permittedToEnter === true;
  /** facts that look bad are only a warning when Tamreer permits entry all the same */
  const bad = allowed ? 'warn' : 'bad';
  const status = STATUS[r.kind][r.status?.code ?? ''];
  if (status) {
    // the decision comes first: an active visa with a refusal must not read as good news
    const no = r.permittedToEnter === false ? { en: 'entry is not permitted', ar: 'الدخول غير مسموح' } : { en: 'entry is not confirmed', ar: 'الدخول غير مؤكد' };
    if (status.open && !allowed) out.push({ tone: 'bad', text: { en: `${status.text.en.slice(0, -1)}, but ${no.en}. ${ASK.en}`, ar: `${status.text.ar.slice(0, -1)}، لكن ${no.ar}. ${ASK.ar}` } });
    else if (!status.open && allowed) out.push({ tone: 'warn', text: { en: `The visa status is "${r.status!.en || r.status!.ar}", but Tamreer permits entry. Check again shortly before travel.`, ar: `حالة التأشيرة "${r.status!.ar || r.status!.en}"، لكن خدمة تمرير تسمح بالدخول. تحقق مرة أخرى قبل السفر بوقت قصير.` } });
    else out.push({ tone: status.tone, text: status.text });
  }
  const end = r.kind === 'er' ? r.returnBefore : r.expiryDate;
  const lapsed = r.kind === 'er' && r.status?.code === '1';
  if (isDate(end) && (status?.open || lapsed)) {
    const n = until(end), er = r.kind === 'er';
    out.push(n > 0
      ? { tone: lapsed ? bad : n <= SOON ? 'warn' : 'ok', text: er ? { en: `${daysEn(n)} left until the return-before date (${end}).`, ar: `باقي ${daysAr(n)} على تاريخ العودة (${ltr(end)}).` } : { en: `${daysEn(n)} left until the visa expires (${end}).`, ar: `باقي ${daysAr(n)} على انتهاء التأشيرة (${ltr(end)}).` } }
      : n === 0
        ? { tone: 'warn', text: er ? { en: 'The return-before date is today.', ar: 'تاريخ العودة هو اليوم.' } : { en: 'The visa expires today.', ar: 'تنتهي التأشيرة اليوم.' } }
        : { tone: bad, text: er ? { en: `The return-before date was ${daysEn(-n)} ago (${end}).`, ar: `مضى على تاريخ العودة ${daysAr(-n)} (${ltr(end)}).` } : { en: `The visa expired ${daysEn(-n)} ago (${end}).`, ar: `مضى على انتهاء التأشيرة ${daysAr(-n)} (${ltr(end)}).` } });
  }
  if (r.kind === 'er' && isDate(r.iqamaExpiry)) {
    // premium residents have no sponsor
    const renew = r.premium ? { en: 'Renew it', ar: 'جدّدها' } : { en: 'Ask the employer or sponsor to renew it', ar: 'اطلب من صاحب العمل أو الكفيل تجديدها' };
    if (until(r.iqamaExpiry) < 0) out.push({ tone: bad, text: { en: `The iqama expired on ${r.iqamaExpiry}. ${renew.en}.`, ar: `انتهت الإقامة في ${ltr(r.iqamaExpiry)}. ${renew.ar}.` } });
    else if (status?.open && isDate(r.returnBefore) && r.iqamaExpiry < r.returnBefore) out.push({ tone: 'warn', text: { en: `The iqama ends on ${r.iqamaExpiry}, before the return-before date. ${renew.en} in time.`, ar: `تنتهي الإقامة في ${ltr(r.iqamaExpiry)}، قبل تاريخ العودة. ${renew.ar} في الوقت المناسب.` } });
  }
  return out;
}

/** What the customer sends the team on WhatsApp: the reference and the decision, no personal details. */
export function reportHelpMessage(r: VisaReport, lang: 'en' | 'ar'): string {
  return lang === 'ar' ? `مرحباً جريس لينك للسفر، أحتاج إلى مساعدة بخصوص التحقق من تأشيرتي.\nالنتيجة: ${r.verdict.ar}\nالمرجع: ${r.reference}` : `Hello GraceLink Travel, I need help with my visa check.\nResult: ${r.verdict.en}\nReference: ${r.reference}`;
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
    advice: adviceOf(r, o.at),
    rows: rowsOf(r),
    notes: [
      { en: 'Details from Tamreer, the visa check service of Muqeem, at the time shown above. They can change: check again before travel.', ar: 'البيانات من خدمة تمرير للتحقق من التأشيرات في مقيم، في الوقت المبين أعلاه. قد تتغير، فتحقق منها مرة أخرى قبل السفر.' },
      { en: 'Information report by GraceLink Travel & Tourism. It is not a visa and not a government document.', ar: 'تقرير معلومات من جريس لينك للسفر والسياحة. ليس تأشيرة ولا وثيقة حكومية.' },
    ],
    offices: (o.offices ?? []).filter((x) => x.phones.length), website: (o.website ?? '').replace(/^https?:\/\//, '').replace(/\/$/, ''),
  };
}
