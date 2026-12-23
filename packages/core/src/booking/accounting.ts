/**
 * Double-entry bookkeeping for direct sales. Every money event (sale, supplier cost, card fee,
 * refund, manual entry) becomes one journal entry whose debits equal its credits, per currency.
 * Reports (trial balance, profit and loss, VAT) are sums over journal lines.
 */

export type AccountType = 'asset' | 'liability' | 'equity' | 'income' | 'expense';

export interface Account {
  code: string;
  name: string;
  type: AccountType;
  /** system accounts are used by automatic entries and cannot be deleted */
  system?: boolean;
}

/** Default chart of accounts (UK style codes). Admins can add their own accounts. */
export const DEFAULT_ACCOUNTS: Account[] = [
  { code: '1100', name: 'Card payments clearing (Stripe)', type: 'asset', system: true },
  { code: '1200', name: 'Bank account', type: 'asset', system: true },
  { code: '1300', name: 'Supplier balances (prepaid, e.g. Duffel)', type: 'asset', system: true },
  { code: '1400', name: 'Commission receivable (LiteAPI)', type: 'asset', system: true },
  { code: '2100', name: 'Customer refunds payable', type: 'liability', system: true },
  { code: '2200', name: 'VAT payable', type: 'liability', system: true },
  { code: '2300', name: 'Suppliers payable', type: 'liability', system: true },
  { code: '3000', name: "Owner's equity", type: 'equity', system: true },
  { code: '4000', name: 'Sales: travel (supplier price passed through)', type: 'income', system: true },
  { code: '4100', name: 'Sales: GraceLink margin and fees (net of VAT)', type: 'income', system: true },
  { code: '4200', name: 'Commission income', type: 'income', system: true },
  { code: '4900', name: 'Sales refunds', type: 'income', system: true },
  { code: '5000', name: 'Cost of travel sold', type: 'expense', system: true },
  { code: '5100', name: 'Card processing fees', type: 'expense', system: true },
  { code: '6000', name: 'Overheads', type: 'expense', system: false },
];

export interface JournalLine {
  account: string;
  /** minor units; exactly one of debit/credit is positive */
  debit: number;
  credit: number;
  currency: string;
  memo?: string;
}

export interface JournalEntry {
  date: string; // YYYY-MM-DD
  kind: 'sale' | 'cost' | 'fee' | 'refund' | 'supplier_refund' | 'manual';
  memo: string;
  booking_id?: string;
  invoice_id?: string;
  lines: JournalLine[];
}

const dr = (account: string, amount: number, currency: string, memo?: string): JournalLine => ({ account, debit: amount, credit: 0, currency, memo });
const cr = (account: string, amount: number, currency: string, memo?: string): JournalLine => ({ account, debit: 0, credit: amount, currency, memo });

/** Throws unless the entry balances per currency and every line is a positive whole amount. */
export function assertBalanced(e: JournalEntry): void {
  if (!e.lines.length) throw new Error('Journal entry has no lines');
  const by = new Map<string, number>();
  for (const l of e.lines) {
    if (!Number.isSafeInteger(l.debit) || !Number.isSafeInteger(l.credit) || l.debit < 0 || l.credit < 0) throw new Error('Amounts must be whole minor units, not negative');
    if ((l.debit > 0) === (l.credit > 0)) throw new Error('Each line is either a debit or a credit');
    if (!/^[A-Z]{3}$/.test(l.currency)) throw new Error('Invalid currency');
    by.set(l.currency, (by.get(l.currency) ?? 0) + l.debit - l.credit);
  }
  for (const [cur, diff] of by) if (diff !== 0) throw new Error(`Journal entry does not balance in ${cur} (${diff})`);
}

/** Drop zero lines (a sale with no VAT has no VAT line). */
function clean(e: JournalEntry): JournalEntry {
  const out = { ...e, lines: e.lines.filter((l) => l.debit > 0 || l.credit > 0) };
  assertBalanced(out);
  return out;
}

export interface SaleAmounts {
  sell: number; // charged to the customer
  supplier: number; // what the supplier charged
  vat: number; // VAT inside the margin
  currency: string;
}

/** Customer paid: money due from the card processor; income split into pass-through, margin and VAT. */
export function saleEntry(date: string, a: SaleAmounts, ref: { booking_id: string; invoice_id?: string; memo: string }): JournalEntry {
  const margin = a.sell - a.supplier;
  return clean({
    date, kind: 'sale', memo: ref.memo, booking_id: ref.booking_id, invoice_id: ref.invoice_id,
    lines: [
      dr('1100', a.sell, a.currency, 'Card payment'),
      cr('4000', a.supplier, a.currency, 'Travel price'),
      cr('4100', Math.max(0, margin - a.vat), a.currency, 'Margin and fees'),
      cr('2200', margin > 0 ? a.vat : 0, a.currency, 'VAT on margin'),
      // a sale below cost (negative margin) is recorded as a loss against margin income
      ...(margin < 0 ? [dr('4100', -margin, a.currency, 'Sold below cost')] : []),
    ],
  });
}

/** Supplier charged GraceLink: from a prepaid balance (Duffel), or on GraceLink's card or credit line (LiteAPI). */
export function costEntry(date: string, amount: number, currency: string, ref: { booking_id: string; memo: string; prepaid?: boolean }): JournalEntry {
  return clean({ date, kind: 'cost', memo: ref.memo, booking_id: ref.booking_id, lines: [dr('5000', amount, currency, 'Travel cost'), cr(ref.prepaid === false ? '2300' : '1300', amount, currency)] });
}

/** Card processor fee, taken from the clearing balance. */
export function feeEntry(date: string, amount: number, currency: string, ref: { booking_id: string; memo: string }): JournalEntry {
  return clean({ date, kind: 'fee', memo: ref.memo, booking_id: ref.booking_id, lines: [dr('5100', amount, currency, 'Card fee'), cr('1100', amount, currency)] });
}

/** The customer paid the supplier, which owes GraceLink its commission (`back`: the booking was cancelled). */
export function commissionEntry(date: string, amount: number, currency: string, ref: { booking_id: string; memo: string }, back = false): JournalEntry {
  const lines = back ? [dr('4200', amount, currency, 'Commission cancelled'), cr('1400', amount, currency)] : [dr('1400', amount, currency, 'Commission due'), cr('4200', amount, currency)];
  return clean({ date, kind: back ? 'refund' : 'sale', memo: ref.memo, booking_id: ref.booking_id, lines });
}

/** Money returned to the customer (VAT on the refunded margin share is reversed). */
export function refundEntry(date: string, amount: number, vat: number, currency: string, ref: { booking_id: string; invoice_id?: string; memo: string }): JournalEntry {
  return clean({
    date, kind: 'refund', memo: ref.memo, booking_id: ref.booking_id, invoice_id: ref.invoice_id,
    lines: [dr('4900', amount - vat, currency, 'Refund to customer'), dr('2200', vat, currency, 'VAT reversed'), cr('1100', amount, currency)],
  });
}

/** Supplier refunded GraceLink: back to the prepaid balance, or off what is owed on the card or credit line. */
export function supplierRefundEntry(date: string, amount: number, currency: string, ref: { booking_id: string; memo: string; prepaid?: boolean }): JournalEntry {
  return clean({ date, kind: 'supplier_refund', memo: ref.memo, booking_id: ref.booking_id, lines: [dr(ref.prepaid === false ? '2300' : '1300', amount, currency, 'Supplier refund'), cr('5000', amount, currency)] });
}

// ---------------- reports ----------------

export interface LedgerLine { account: string; debit: number; credit: number; currency: string; date: string }

export interface TrialBalanceRow { account: string; currency: string; debit: number; credit: number; balance: number }

/** Totals per account and currency; balance is debit − credit. */
export function trialBalance(lines: LedgerLine[]): TrialBalanceRow[] {
  const m = new Map<string, TrialBalanceRow>();
  for (const l of lines) {
    const k = `${l.account}|${l.currency}`;
    const r = m.get(k) ?? { account: l.account, currency: l.currency, debit: 0, credit: 0, balance: 0 };
    r.debit += l.debit; r.credit += l.credit; r.balance = r.debit - r.credit;
    m.set(k, r);
  }
  return [...m.values()].sort((a, b) => a.account.localeCompare(b.account) || a.currency.localeCompare(b.currency));
}

export interface ProfitAndLoss {
  currency: string;
  income: { account: string; amount: number }[];
  expenses: { account: string; amount: number }[];
  totalIncome: number;
  totalExpenses: number;
  profit: number;
}

/** Profit and loss per currency from income and expense accounts. */
export function profitAndLoss(lines: LedgerLine[], accounts: Account[]): ProfitAndLoss[] {
  const type = new Map(accounts.map((a) => [a.code, a.type]));
  const out = new Map<string, ProfitAndLoss>();
  for (const row of trialBalance(lines)) {
    const t = type.get(row.account);
    if (t !== 'income' && t !== 'expense') continue;
    const p = out.get(row.currency) ?? { currency: row.currency, income: [], expenses: [], totalIncome: 0, totalExpenses: 0, profit: 0 };
    if (t === 'income') { const amt = row.credit - row.debit; p.income.push({ account: row.account, amount: amt }); p.totalIncome += amt; }
    else { const amt = row.debit - row.credit; p.expenses.push({ account: row.account, amount: amt }); p.totalExpenses += amt; }
    p.profit = p.totalIncome - p.totalExpenses;
    out.set(row.currency, p);
  }
  return [...out.values()];
}

/** Output VAT (account 2200) per currency: charged, reversed, net payable. */
export function vatReport(lines: LedgerLine[]): { currency: string; charged: number; reversed: number; payable: number }[] {
  const out = new Map<string, { currency: string; charged: number; reversed: number; payable: number }>();
  for (const l of lines) {
    if (l.account !== '2200') continue;
    const r = out.get(l.currency) ?? { currency: l.currency, charged: 0, reversed: 0, payable: 0 };
    r.charged += l.credit; r.reversed += l.debit; r.payable = r.charged - r.reversed;
    out.set(l.currency, r);
  }
  return [...out.values()];
}

/** CSV with one row per journal line, for import into Xero, QuickBooks or a spreadsheet. */
export function journalCsv(rows: { entry_id: string; date: string; kind: string; memo: string; account: string; account_name: string; debit: number; credit: number; currency: string; reference: string }[], toDecimal: (minor: number, currency: string) => string): string {
  const esc = (v: string) => {
    let s = v;
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // spreadsheet formula injection
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const head = ['Entry', 'Date', 'Type', 'Description', 'Account code', 'Account', 'Debit', 'Credit', 'Currency', 'Reference'];
  const body = rows.map((r) => [r.entry_id, r.date, r.kind, r.memo, r.account, r.account_name, r.debit ? toDecimal(r.debit, r.currency) : '', r.credit ? toDecimal(r.credit, r.currency) : '', r.currency, r.reference].map((v) => esc(String(v ?? ''))).join(','));
  return [head.join(','), ...body].join('\r\n') + '\r\n';
}
