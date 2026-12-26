/**
 * The result of a visa check as a card with a report: Download Report (the PDF from the server, fetched as soon as the
 * result shows, so that it is there when somebody presses the button), Print Report and the report as it will look.
 * Used on the visa page and in the admin panel. The details stay in this page's memory and are gone when it is closed.
 */
import type { VisaReport } from '@gracelink/core';

type Lang = 'en' | 'ar';
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const icon = (d: string) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const SIGNS = { yes: icon('<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>'), no: icon('<circle cx="12" cy="12" r="10"/><path d="m15 9-6 6M9 9l6 6"/>'), unknown: icon('<circle cx="12" cy="12" r="10"/><path d="M8 12h8"/>') };
const DOWNLOAD = icon('<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/>');
const PRINT = icon('<path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><path d="M6 9V3a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v6"/><rect x="6" y="14" width="12" height="8" rx="1"/>');

const WORDS = {
  en: { result: 'Result', download: 'Download Report', print: 'Print Report', doc: 'Generated Certificate', making: 'Preparing…', failed: 'The report could not be downloaded. Please try again.' },
  ar: { result: 'النتيجة', download: 'تنزيل التقرير', print: 'طباعة التقرير', doc: 'الشهادة', making: 'جارٍ التحضير…', failed: 'تعذّر تنزيل التقرير. حاول مرة أخرى.' },
} as const;

const tone = (r: VisaReport) => (r.permitted === true ? 'yes' : r.permitted === false ? 'no' : 'unknown');
const ar = (s: string, tag = 'span') => `<${tag} dir="rtl" lang="ar">${esc(s)}</${tag}>`;
const both = (w: { en: string; ar: string }) => (w.en === w.ar ? `<bdi>${esc(w.en)}</bdi>` : `${esc(w.en)} / <bdi lang="ar">${esc(w.ar)}</bdi>`);

/** Keeps a date, with the brackets around it, on one line. */
const dates = (html: string) => html.replace(/\(?\u2066?\d{4}-\d{2}-\d{2}\u2069?\)?/g, '<span class="nb">$&</span>');
/** What the details mean: a coloured dot and a sentence. */
const advice = (r: VisaReport, line: (w: { en: string; ar: string }) => string) => (r.advice.length ? `<ul class="advice">${r.advice.map((a) => `<li class="${a.tone}">${dates(line(a.text))}</li>`).join('')}</ul>` : '');

/** One A4 sheet, English and Arabic side by side, whatever the language of the page. */
export function sheet(r: VisaReport): string {
  return `<div class="sheet" lang="en"><div class="sheet-frame">
    <div class="sheet-top"><div class="sheet-logo"><img src="/brand/mark-blue.webp" width="294" height="192" alt=""><img src="/brand/wordmark-blue-tag.webp" width="480" height="123" alt="GraceLink Travel &amp; Tourism"></div>
      <div class="sheet-name"><p>${esc(r.title.en)}</p>${ar(r.title.ar, 'p')}</div></div>
    <div class="sheet-when"><p>Reference: ${esc(r.reference)}</p><div><p>${esc(r.checked.en)}</p>${ar(r.checked.ar, 'p')}</div></div>
    ${r.test ? `<p class="sheet-test">${both(r.test)}</p>` : ''}
    <div class="sheet-verdict ${tone(r)}">${SIGNS[tone(r)]}<span>${esc(r.verdict.en)}</span>${ar(r.verdict.ar)}</div>
    ${advice(r, (w) => `<span>${esc(w.en)}</span>${ar(w.ar)}`)}
    <div class="sheet-rows">${r.rows.map((x) => `<div><span>${esc(x.label.en)}</span><strong>${both(x.value)}</strong>${ar(x.label.ar)}</div>`).join('')}</div>
    <div class="sheet-notes">${r.notes.map((n) => `<div><p>${esc(n.en)}</p>${ar(n.ar, 'p')}</div>`).join('')}</div>
    <div class="sheet-foot"><p><span>GraceLink Travel &amp; Tourism</span><span>${esc(r.website)}</span></p>${r.offices.map((o) => `<p>${esc(o.name.en)}: ${esc(o.phones.join(', '))}</p>`).join('')}</div>
  </div></div>`;
}

/** Takes the report away again, on the screen and for the printer. */
export function clearReport(el: HTMLElement) {
  document.querySelectorAll('.print-only').forEach((x) => x.remove());
  el.replaceChildren();
}

export function showReport(el: HTMLElement, { report: r, code }: { report: VisaReport; code: string }, o: { lang: Lang; url: string }) {
  const w = WORDS[o.lang];
  clearReport(el);
  el.innerHTML = `<div class="vr" tabindex="-1">
    <div class="vr-head"><div class="vr-title"><h2>${w.result}</h2><span class="vr-badge ${tone(r)}">${SIGNS[tone(r)]}${esc(r.verdict[o.lang])}</span></div>
      <div class="vr-btns"><button type="button" data-download>${DOWNLOAD}<span>${w.download}</span></button><button type="button" data-print>${PRINT}<span>${w.print}</span></button></div></div>
    <p class="vr-error no" role="alert" hidden></p>
    ${r.test ? `<p class="vr-test no">${esc(r.test[o.lang])}</p>` : ''}
    ${advice(r, (w) => esc(w[o.lang]))}
    <dl class="vr-rows">${r.rows.map((x) => `<div><dt>${esc(x.label[o.lang])}</dt> <dd><bdi>${esc(x.value[o.lang])}</bdi></dd></div>`).join('')}</dl>
    <div class="vr-doc"><h3>${w.doc}</h3><div class="sheet-box" role="img" aria-label="${esc(`${r.title[o.lang]}: ${r.verdict[o.lang]}`)}">${sheet(r)}</div></div>
  </div>`;
  const page = document.createElement('div');
  page.className = 'print-only';
  page.innerHTML = sheet(r);
  document.body.append(page);

  const error = el.querySelector<HTMLElement>('.vr-error')!;
  const button = el.querySelector<HTMLButtonElement>('[data-download]')!, label = button.querySelector('span')!;
  el.querySelector('[data-print]')!.addEventListener('click', () => window.print());
  const get = async () => {
    const res = await fetch(o.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code }) });
    if (!res.ok) throw new Error(o.lang === 'en' ? (await res.json().catch(() => null))?.error || w.failed : w.failed);
    return res.blob();
  };
  let pdf: Promise<Blob | null> = get().catch(() => null); // when this did not work, the button tries again
  button.addEventListener('click', async () => {
    button.disabled = true; label.textContent = w.making; error.hidden = true;
    try {
      const file = (await pdf) ?? await get();
      pdf = Promise.resolve(file);
      const href = URL.createObjectURL(file);
      const a = Object.assign(document.createElement('a'), { href, download: `GraceLink-visa-report-${r.reference}.pdf` });
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(href), 60_000);
    } catch (e) {
      error.textContent = e instanceof Error && !(e instanceof TypeError) ? e.message : w.failed;
      error.hidden = false;
    } finally { button.disabled = false; label.textContent = w.download; }
  });
}
