import type { AppContext } from './platform';
import { now } from './repo';
import { rateLimitAllow } from './search';

/** Tells staff about bookings that need a person. An email that could not be delivered is reported once. */
export async function checkOperations(app: AppContext) {
  const counts = await app.db.first<{ attention: number; stalled: number }>(
    `SELECT (SELECT COUNT(*) FROM bookings WHERE test_mode=0 AND status='needs_attention') AS attention,
      (SELECT COUNT(*) FROM bookings WHERE test_mode=0 AND status IN ('booking','authorized') AND updated_at<?) AS stalled`,
    now() - 30 * 60_000);
  const mails = await app.db.all<{ booking_id: string; kind: string; ref: string }>(
    'SELECT m.booking_id, m.kind, b.ref FROM mail_retries m JOIN bookings b ON b.id=m.booking_id WHERE m.attempts>=4 ORDER BY m.due_at LIMIT 20');
  if (!counts || !(counts.attention || counts.stalled || mails.length)) return;
  const refs = mails.map((m) => m.ref).join(', ');
  const reported = async () => { for (const m of mails) await app.db.run('DELETE FROM mail_retries WHERE booking_id=? AND kind=? AND attempts>=4', m.booking_id, m.kind); };
  console.error('GraceLink operations alert', { ...counts, undelivered: refs });
  const { EMAIL, EMAIL_FROM, OPS_EMAIL } = app.env;
  // nobody to write to: the line above and the booking's history are the report
  if (!EMAIL || !EMAIL_FROM || !OPS_EMAIL) return reported();
  if (!await rateLimitAllow(app, 'ops:alert', 1, 3600)) return;
  await EMAIL.send({
    from: { name: 'GraceLink Travel', email: EMAIL_FROM }, to: OPS_EMAIL,
    subject: 'GraceLink bookings need review',
    text: [
      counts.attention ? `Bookings that need attention: ${counts.attention}.` : '',
      counts.stalled ? `Bookings that have not moved for 30 minutes: ${counts.stalled}.` : '',
      mails.length ? `Emails to these customers could not be delivered: ${refs}. Check the address in the booking's history and contact the customer. This is reported once.` : '',
      'Open Bookings in the admin panel.',
    ].filter(Boolean).join('\n'),
  });
  await reported();
}
