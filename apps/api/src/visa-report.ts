/**
 * The report a person gets after a visa check. Nothing of it is kept here: the page receives the report together
 * with a sealed copy (encrypted and signed), and sends that copy back for the PDF. So a PDF can only be made from
 * an answer Tamreer gave, never from details somebody typed or changed.
 */
import { visaReport, type VisaReport } from '@gracelink/core';
import type { AppContext } from './platform';
import { getContent } from './repo';
import { decryptSecret, encryptSecret } from './security';
import { getSellSetup } from './selling';
import type { CheckOutcome } from './tamreer';

const AAD = 'visa-report';
const VALID_MS = 30 * 60_000;

export async function makeReport(app: AppContext, out: Extract<CheckOutcome, { ok: true }>, environment: 'test' | 'production'): Promise<{ report: VisaReport; code: string } | null> {
  if (!out.result.found) return null;
  const [contacts, sell] = await Promise.all([getContent(app.db, 'contacts') as Promise<{ offices?: VisaReport['offices'] }>, getSellSetup(app.db)]);
  const report = visaReport(out.result, {
    reference: out.id.toUpperCase(), at: out.at, test: environment === 'test', website: sell.company.website,
    offices: (contacts?.offices ?? []).map((o) => ({ name: { en: o.name?.en ?? '', ar: o.name?.ar ?? '' }, phones: (o.phones ?? []).slice(0, 4) })),
  });
  return { report, code: await encryptSecret(JSON.stringify({ until: Date.now() + VALID_MS, report }), app.env.ENCRYPTION_KEY, AAD) };
}

/** The report in a sealed copy; null when it is too old or was not made here. */
export async function openReport(app: AppContext, code: string): Promise<VisaReport | null> {
  try {
    const v = JSON.parse(await decryptSecret(code, app.env.ENCRYPTION_KEY, AAD)) as { until: number; report: VisaReport };
    return v.until > Date.now() ? v.report : null;
  } catch { return null; }
}
