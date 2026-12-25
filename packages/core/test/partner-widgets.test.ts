import { describe, expect, it } from 'vitest';
import { readPartnerCode } from '../src/partner-widgets';
import { PartnerWidgetsSchema } from '../src/partner-widgets-schema';

describe('codes pasted for the partners section', () => {
  it('takes the script address out of a widget code', () => {
    expect(readPartnerCode('<script async src="https://tpwgt.com/content?trs=12&amp;shmarker=345&promo_id=7879" charset="utf-8"></script>'))
      .toEqual({ kind: 'widget', script: 'https://tpwgt.com/content?trs=12&shmarker=345&promo_id=7879' });
    expect(readPartnerCode("<div>x</div>\n<SCRIPT charset='utf-8' src='//www.travelpayouts.com/widgets/a.js?v=1' async></SCRIPT>")).toEqual({ kind: 'widget', script: 'https://www.travelpayouts.com/widgets/a.js?v=1' });
    expect(readPartnerCode(' https://tp.media/content?promo_id=1 ')).toMatchObject({ kind: 'widget' });
  });
  it('recognises a White Label and a banner', () => {
    expect(readPartnerCode('<script type="module" src="https://tpwgts.com/wl_web/main.js?wl_id=1234&x=<b>"></script>')).toEqual({ kind: 'whitelabel', script: 'https://tpwgts.com/wl_web/main.js?wl_id=1234' });
    expect(readPartnerCode('<a href="https://tp.media/click?shmarker=1&promo_id=2" target="_blank"><img src="https://c1.travelpayouts.com/content?promo_id=2" width="300"></a>'))
      .toEqual({ kind: 'banner', link: 'https://tp.media/click?shmarker=1&promo_id=2', image: 'https://c1.travelpayouts.com/content?promo_id=2' });
  });
  it('refuses everything else', () => {
    for (const code of [
      '', 'hello', '<script>alert(1)</script>', '<script src="https://evil.example/x.js"></script>', '<script src="http://tp.media/x"></script>',
      '<script src="https://tp.media.evil.example/x"></script>', '<script src="https://eviltravelpayouts.com/x"></script>', '<script src="https://tp.media@evil.example/x"></script>', '<script src="https://tp.media:8443/x"></script>',
      '<script src="javascript:alert(1)"></script>', '<script src="https://tpwgts.com/wl_web/main.js?wl_id=../../x"></script>',
      '<a href="javascript:alert(1)"><img src="https://c1.travelpayouts.com/x"></a>', '<a href="https://tp.media/click"><img src="data:image/svg+xml,x"></a>', '<a href="https://tp.media/click">Text</a>',
    ]) expect(readPartnerCode(code), code).toHaveProperty('error');
  });
  it('keeps only known fields', () => {
    expect(PartnerWidgetsSchema.parse([{ id: 'a', title: 'A', code: 'https://tpembd.com/content?promo_id=1', extra: 1 }])).toEqual([{ id: 'a', title: 'A', code: 'https://tpembd.com/content?promo_id=1', width: 'medium', active: true }]);
    expect(PartnerWidgetsSchema.safeParse([{ id: 'a', code: 'nope' }]).success).toBe(false);
  });
});
