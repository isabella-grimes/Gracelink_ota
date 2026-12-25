import { describe, expect, it } from 'vitest';
import { reportHelpMessage, visaReport, hijriDate } from '../src/visa-report';
import { ErCheckSchema, normalizeTamreer, parseTamreerToken, publicTamreerResult, tamreerBody, tamreerError, tamreerUrls, VisitCheckSchema } from '../src/tamreer';

describe('Tamreer helpers (integration guide v1.2)', () => {
  it('builds the hosts and paths from the guide', () => {
    expect(tamreerUrls({ environment: 'production', testSignIn: 'production' })).toEqual({
      authenticate: 'https://vv.muqeem.sa/api/v1/integration/authenticate',
      er: 'https://vv.muqeem.sa/api/v1/integration/er/check',
      visit: 'https://vv.muqeem.sa/api/v1/integration/visit/check',
    });
    const t = tamreerUrls({ environment: 'test', testSignIn: 'production' });
    expect(t.er).toBe('https://vv.muqeem.sa/api/test/v1/integration/er/check');
    expect(t.authenticate).toBe('https://vv.muqeem.sa/api/v1/integration/authenticate');
    expect(tamreerUrls({ environment: 'test', testSignIn: 'test' }).authenticate).toBe('https://vv.muqeem.sa/api/test/v1/integration/authenticate');
  });

  it('builds request bodies with one base input and one cross-match field', () => {
    const er = ErCheckSchema.parse({ kind: 'er', base: 'iqamaNumber', number: '2000000000', crossCheckBy: 'visaNumber', crossValue: '25176165' });
    expect(tamreerBody(er)).toEqual({ crossCheckBy: 'visaNumber', iqamaNumber: '2000000000', visaNumber: '25176165' });
    const visit = VisitCheckSchema.parse({ kind: 'visit', base: 'visaNumber', number: '125552', birthDate: '1990-01-28' });
    expect(tamreerBody(visit)).toEqual({ birthDate: '1990-01-28', visaNumber: '125552' });
  });

  it('validates numbers and dates', () => {
    const er = (x: object) => ErCheckSchema.safeParse({ kind: 'er', base: 'iqamaNumber', number: '2000000000', crossCheckBy: 'birthDate', crossValue: '1999-01-01', ...x }).success;
    expect(er({})).toBe(true);
    expect(er({ number: '1000000000' })).toBe(false);
    expect(er({ crossCheckBy: 'iqamaNumber', crossValue: '2000000001' })).toBe(false);
    expect(er({ crossValue: '01/01/1999' })).toBe(false);
    expect(er({ crossCheckBy: 'passportNumber', crossValue: 'AA-123' })).toBe(false);
    const visit = (x: object) => VisitCheckSchema.safeParse({ kind: 'visit', base: 'borderID', number: '3000000000', birthDate: '1980-01-01', ...x }).success;
    expect(visit({})).toBe(true);
    expect(visit({ number: '2000000000' })).toBe(false);
    expect(visit({ base: 'visaNumber', number: '1234' })).toBe(false);
  });

  it('reads the token under either spelling the guide uses', () => {
    expect(parseTamreerToken({ expiresIn: 86400000, id_token: 'a' })).toEqual({ token: 'a', expiresInMs: 86400000 });
    expect(parseTamreerToken({ expireIn: 1000, Id_token: 'b' })).toEqual({ token: 'b', expiresInMs: 1000 });
    expect(parseTamreerToken({})).toBeNull();
  });

  it('maps Elm problem types to short errors', () => {
    expect(tamreerError(401, { type: 'https://www.elm.sa/problem/unauthorized-app-id', title: 'Bad Credentials', status: 401 })).toMatchObject({ kind: 'auth', http: 401 });
    expect(tamreerError(401, { type: 'https://www.elm.sa/problem/expired-app-id' }).message).toContain('expired');
    expect(tamreerError(400, { type: 'https://www.elm.sa/problem/constraint-violation' }).kind).toBe('invalid');
    expect(tamreerError(500, { type: 'https://www.elm.sa/problem/muqeem-exception', transaction_id: '123456', code: 'MQM-S-0001' })).toMatchObject({ kind: 'unavailable', code: 'MQM-S-0001', transactionId: '123456' });
  });

  it('normalizes the guide\'s example answer and hides personal details from the public view', () => {
    const example = { success: true, message: null, permittedToEnter: false, data: { iqamaNumber: '2000000000', visaNumber: '10001', fullName: 'AHMED OMAR', status: { ar: 'منتهية', en: 'Expired', code: '1' }, passportNumber: 'AA1234567', type: { ar: 'مفرد', en: 'SINGLE', code: '1' }, duration: 60, returnBeforeGre: '2024-07-21', returnBeforeHij: 14460115, insideKingdom: false, issueDateGre: '2023-07-26', issueDateHij: 14450108, birthDateGre: '1999-01-01', birthDateHij: 14190913, iqamaExpiryGre: '2026-12-30', iqamaExpiryHij: 14480721, premium: false } };
    const r = normalizeTamreer('er', example);
    expect(r).toMatchObject({ found: true, permittedToEnter: false, fullName: 'AHMED OMAR', durationDays: 60, returnBefore: '2024-07-21', insideKingdom: false, iqamaExpiry: '2026-12-30', status: { en: 'Expired', code: '1' } });
    const pub = JSON.stringify(publicTamreerResult(r));
    for (const s of ['AHMED', 'AA1234567', '1999-01-01', '2000000000', '2026-12-30']) expect(pub).not.toContain(s);
    expect(normalizeTamreer('visit', { success: false, message: 'Not found', permittedToEnter: false, data: null })).toMatchObject({ found: false, message: 'Not found', status: null });
  });

  it('puts the check of a resident into a report: every detail, in order, in both languages', () => {
    const data = { iqamaNumber: '2000000001', visaNumber: '10002', fullName: 'AHMED OMAR', status: { ar: 'سارية', en: 'Active', code: '2' }, passportNumber: 'AA1234561', type: null, duration: 1, returnBeforeGre: '2030-07-21', returnBeforeHij: 14520301, insideKingdom: false, issueDateGre: '2030-01-22', issueDateHij: 14510917, birthDateGre: '1999-01-02', birthDateHij: 14190914, iqamaExpiryGre: '2030-12-28', iqamaExpiryHij: null, premium: true };
    const r = visaReport(normalizeTamreer('er', { success: true, message: null, permittedToEnter: true, data }), { reference: 'VC1', at: Date.UTC(2026, 11, 25, 21, 30), test: false, offices: [{ name: { en: 'UK', ar: 'بريطانيا' }, phones: ['+44 1'] }, { name: { en: 'Empty', ar: '' }, phones: [] }], website: 'https://gracelinktravel.com/' });
    expect(r).toMatchObject({ kind: 'er', reference: 'VC1', permitted: true, verdict: { en: 'Permitted to Enter' }, test: null, website: 'gracelinktravel.com' });
    expect(r.rows.map((x) => `${x.label.en}: ${x.value.en}`)).toEqual(['Iqama Number: 2000000001', 'Visa Number: 10002', 'Full Name: AHMED OMAR', 'Passport Number: AA1234561', 'Duration: 1 day', 'Return Before Gre: 2030-07-21', 'Return Before Hij: 1452-03-01', 'Inside Kingdom: No', 'Issue Date Gre: 2030-01-22', 'Issue Date Hij: 1451-09-17', 'Birth Date Gre: 1999-01-02', 'Birth Date Hij: 1419-09-14', 'Iqama Expiry Gre: 2030-12-28', 'Iqama Expiry Hij: –', 'Premium: Yes', 'Visa Status: Active']);
    expect(r.rows.every((x) => x.label.ar && x.value.ar)).toBe(true);
    expect(r.checked.en).toContain('26 December 2026'); // half past midnight in Riyadh
    expect(r.checked.en).toContain('00:30');
    expect(r.offices).toHaveLength(1);
  });

  it('reports a visit visa, a refusal, a missing decision and test data for what they are', () => {
    const visit = (permittedToEnter: unknown) => visaReport(normalizeTamreer('visit', { success: true, permittedToEnter, data: { visaNumber: '20002', fullName: 'Mohammed Ali', birthDateG: '1980-01-01', visaDurationInDays: 90, visaRemainingDuration: 0 } }), { reference: 'VC2', at: 0, test: true });
    expect(visit(false)).toMatchObject({ kind: 'visit', permitted: false, verdict: { en: 'Not Permitted to Enter' }, title: { en: 'Visit Visa Report' }, test: { en: 'TEST DATA: not a real visa' } });
    expect(visit(undefined)).toMatchObject({ permitted: null, verdict: { en: 'Entry permission not stated' } });
    expect(visit(true).rows.find((x) => x.key === 'remaining')!.value.en).toBe('0 days');
  });

  it('shows a Hijri number as a date only when it is one', () => {
    expect([14470115, 14470131, 1447, null].map(hijriDate)).toEqual(['1447-01-15', '14470131', '1447', null]);
  });

  describe('what the details mean', () => {
    const at = Date.UTC(2026, 11, 25, 22); // 26 December in Riyadh
    const er = (code: string, o: object = {}, permitted: boolean | undefined = code === '2') => visaReport(normalizeTamreer('er', { success: true, permittedToEnter: permitted, data: { status: { en: ['Used', 'Expired', 'Active', 'Canceled'][Number(code)], ar: 'x', code }, returnBeforeGre: '2027-03-31', iqamaExpiryGre: '2027-12-31', premium: false, ...o } }), { reference: 'VC1', at, test: false }).advice;
    const said = (a: ReturnType<typeof er>) => a.map((x) => `${x.tone}: ${x.text.en}`);

    it('counts the days in Riyadh time and warns when they run out', () => {
      expect(said(er('2'))).toEqual(['ok: This visa is active.', 'ok: 95 days left until the return-before date (2027-03-31).']);
      expect(er('2')[1].text.ar).toBe('باقي 95 يوماً على تاريخ العودة (\u20662027-03-31\u2069).');
      expect(said(er('2', { returnBeforeGre: '2026-12-27' }))[1]).toBe('warn: 1 day left until the return-before date (2026-12-27).');
      expect(said(er('2', { returnBeforeGre: '2026-12-26' }))[1]).toBe('warn: The return-before date is today.');
      expect(said(er('1', { returnBeforeGre: '2026-12-14' }))).toEqual(['bad: This visa has expired. Ask the employer or sponsor, or our team, what can be done.', 'bad: The return-before date was 12 days ago (2026-12-14).']);
      expect(said(er('0'))).toEqual(['warn: This visa has already been used. A new one may be needed for another trip.']); // no countdown for a used visa
    });

    it('warns about an iqama that ends before the return', () => {
      expect(said(er('2', { iqamaExpiryGre: '2027-02-01' }))[2]).toBe('warn: The iqama ends on 2027-02-01, before the return-before date. Ask the employer or sponsor to renew it in time.');
      expect(said(er('2', { iqamaExpiryGre: '2027-02-01', premium: true }))[2]).toContain('Renew it in time.');
      expect(said(er('3', { iqamaExpiryGre: '2026-11-01' }))).toEqual(['bad: This visa was cancelled and cannot be used.', 'bad: The iqama expired on 2026-11-01. Ask the employer or sponsor to renew it.']);
    });

    it('never contradicts what Tamreer decided', () => {
      expect(said(er('2', {}, false))[0]).toBe('bad: This visa is active, but entry is not permitted. Ask our team before you book or travel.');
      expect(said(visaReport(normalizeTamreer('er', { success: true, data: { status: { en: 'Active', ar: 'x', code: '2' } } }), { reference: 'VC1', at, test: false }).advice)).toEqual(['bad: This visa is active, but entry is not confirmed. Ask our team before you book or travel.']);
      const odd = said(er('1', { returnBeforeGre: '2026-12-14', iqamaExpiryGre: '2026-11-01' }, true));
      expect(odd[0]).toContain('"Expired", but Tamreer permits entry');
      expect(odd.every((x) => x.startsWith('warn: '))).toBe(true);
    });

    it('explains visit visas and stays silent about codes it does not know', () => {
      const visit = (code: string, visaExpiryDateG = '2027-01-05') => said(visaReport(normalizeTamreer('visit', { success: true, permittedToEnter: code === '2', data: { visaStatus: { en: 'S', ar: 'x', code }, visaExpiryDateG } }), { reference: 'VC1', at, test: false }).advice);
      expect(visit('2')).toEqual(['ok: This visa has been issued.', 'warn: 10 days left until the visa expires (2027-01-05).']);
      expect(visit('4')).toEqual(['bad: This visa was rejected and cannot be used.']);
      expect(visit('9')).toEqual([]);
      expect(visit('2', 'soon')).toEqual(['ok: This visa has been issued.']);
    });

    it('asks for help with the reference and the decision only', () => {
      const r = visaReport(normalizeTamreer('er', { success: true, permittedToEnter: false, data: { fullName: 'AHMED OMAR', passportNumber: 'AA1234567', iqamaNumber: '2000000000' } }), { reference: 'VC1', at, test: false });
      expect(reportHelpMessage(r, 'en')).toBe('Hello GraceLink Travel, I need help with my visa check.\nResult: Not Permitted to Enter\nReference: VC1');
      expect(reportHelpMessage(r, 'ar')).toContain('VC1');
    });
  });
});
