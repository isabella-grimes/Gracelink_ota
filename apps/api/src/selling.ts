/** Direct-selling setup (Admin → Selling): company details, pricing rules, VAT, invoices. Kept private (never sent to the site). */
import { SellSetupSchema, sha256Hex, type SellSetup } from '@gracelink/core';
import type { AppContext, Db } from './platform';
import { getPrivateSetting, listConnectors, setPrivateSetting } from './repo';

const KEY = 'sell_setup';

export async function getSellSetup(db: Db): Promise<SellSetup> {
  const raw = await getPrivateSetting(db, KEY);
  if (!raw) return SellSetupSchema.parse({});
  const p = SellSetupSchema.safeParse(JSON.parse(raw));
  // a stored setup that no longer validates switches selling off rather than selling at wrong prices
  return p.success ? p.data : { ...SellSetupSchema.parse({}), enabled: false };
}

export async function saveSellSetup(db: Db, s: SellSetup): Promise<void> {
  await setPrivateSetting(db, KEY, JSON.stringify(s));
}

/** An enabled supplier where the customer pays the supplier: no Stripe account of GraceLink's own is needed. */
export async function supplierTakesCards(app: AppContext): Promise<boolean> {
  return (await listConnectors(app.db)).some((r) => { try { return !!r.enabled && r.kind === 'builtin' && (r.builtin === 'viator' || JSON.parse(r.definition).paymentMethod === 'TRANSACTION_ID'); } catch { return false; } });
}

/** Short hash of the pricing part of the setup, so cached searches change when prices change. */
export async function sellVersion(s: SellSetup): Promise<string> {
  return (await sha256Hex(JSON.stringify([s.enabled, s.markupRules, s.defaultMarkup, s.roundUp, s.checkout.chargeCurrencies]))).slice(0, 12);
}
