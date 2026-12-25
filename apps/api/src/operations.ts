import type { AppContext } from './platform';
import { now } from './repo';
import { rateLimitAllow } from './search';

export async function checkOperations(app: AppContext) {
  const counts = await app.db.first<{ attention: number; delivery: number; stalled: number }>(
    `SELECT (SELECT COUNT(*) FROM bookings WHERE test_mode=0 AND status='needs_attention') AS attention,
      (SELECT COUNT(*) FROM mail_retries WHERE attempts>=4) AS delivery,
      (SELECT COUNT(*) FROM bookings WHERE test_mode=0 AND status IN ('booking','authorized') AND updated_at<?) AS stalled`,
    now() - 30 * 60_000);
  if (!counts || !(counts.attention || counts.delivery || counts.stalled)) return;
  console.error('GraceLink operations alert', counts);
  const { EMAIL, EMAIL_FROM, OPS_EMAIL } = app.env;
  if (!EMAIL || !EMAIL_FROM || !OPS_EMAIL || !await rateLimitAllow(app, 'ops:alert', 1, 3600)) return;
  await EMAIL.send({
    from: { name: 'GraceLink Travel', email: EMAIL_FROM }, to: OPS_EMAIL,
    subject: 'GraceLink bookings need review',
    text: `Needs attention: ${counts.attention}. Stalled: ${counts.stalled}. Email retries exhausted: ${counts.delivery}. Check the administration panel and server logs.`,
  });
}
