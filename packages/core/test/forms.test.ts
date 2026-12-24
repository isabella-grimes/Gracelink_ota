import { describe, expect, it } from 'vitest';
import * as z from 'zod';
import { ConnectorDefinitionSchema, GlobalVisaRequestSchema, SellSetupSchema, VisaRequestSchema, VisaSetupSchema } from '../src';

const words = (s: z.ZodType, v: unknown) => { const r = s.safeParse(v); return r.success ? [] : r.error.issues.map((i) => i.message); };

describe('defaults inside groups', () => {
  it('an empty selling setup has every default, also those inside its groups', () => {
    const s = SellSetupSchema.parse({});
    expect(s.company.legalName).toBe('Grace Link Travel & Tourism Company Ltd.');
    expect(s.defaultMarkup).toEqual({ percent: 0, fixed: 0, perPassenger: 0, minMarkup: 0, maxMarkup: 0 });
    expect(s.vat).toMatchObject({ treatment: 'none', rate: 20 });
    expect(s.invoices.prefix).toBe('GLT');
    expect(s.checkout).toMatchObject({ termsUrl: '/terms/', passportRetentionDays: 90 });
  });

  it('a connector without limits gets the safe ones', () => {
    const d = ConnectorDefinitionSchema.parse({ name: 'Test', category: 'flights', baseUrls: {}, search: {}, mapping: { itemsPath: '$.x', fields: {} }, deeplink: { template: 'https://a.example/' } });
    expect(d.limits).toMatchObject({ rateLimit: { requests: 60, perSeconds: 60 }, timeoutMs: 8000, retries: 1, maxResponseBytes: 2_000_000 });
    expect(d.search).toMatchObject({ method: 'GET', pagination: { type: 'none', maxPages: 1 }, polling: { enabled: false, maxAttempts: 6 } });
    expect(d.postback.params.subId).toBe('sub_id');
  });

  it('two visa setups never share their default services', () => {
    const a = VisaSetupSchema.parse({}), b = VisaSetupSchema.parse({});
    expect(a.tamreer.dailyLimit).toBe(200);
    expect(a.global.retentionDays).toBe(60);
    a.general[0].name.en = 'changed';
    expect(b.general[0].name.en).toBe('Services for KSA residents');
  });
});

describe('what a wrong input says', () => {
  it('uses plain words, without types and patterns', () => {
    const s = z.object({ text: z.string().min(1).max(3), n: z.number().int().min(2).max(5), pick: z.enum(['a', 'b']), code: z.string().regex(/^[A-Z]$/), web: z.string().url() });
    expect(words(s, {})).toEqual(['Required', 'Required', 'Required', 'Required', 'Required']);
    expect(words(s, { text: 'long', n: 9, pick: 'c', code: 'aa', web: 'x' })).toEqual(['Too long: at most 3 characters', 'Must be at most 5', 'Must be one of: a, b', 'Invalid format', 'Enter a full web address, starting with https://']);
    expect(words(s, { text: 1, n: 2.5, pick: 'a', code: 'A', web: 'https://a.example' })).toEqual(['Must be text', 'Must be a whole number']);
  });

  it("keeps a form's own words", () => {
    expect(words(VisaRequestSchema, { service: 'x', name: 'A', phone: '1', consent: false })).toEqual(['Enter your full name', 'Enter a phone number', 'Please agree so our team can contact you']);
    expect(words(GlobalVisaRequestSchema.shape.email, 'nobody')).toEqual(['Enter an email address']);
  });
});
