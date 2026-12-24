/**
 * Lost phone and no recovery codes left, and no other super admin to help: turns two-step login off for
 * one person. Runs on the server only (deploy/server/two-step-off.sh); whoever can run it owns the server.
 */
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';

const email = (process.argv[2] || '').trim().toLowerCase();
if (!email) { console.error('Which email address? Usage: two-step-off.sh <email>'); process.exit(1); }

const db = new DatabaseSync(join(process.env.DATA_DIR || '/data', 'gracelink.sqlite'));
db.exec('PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;');
const user = db.prepare('SELECT id, totp_enc IS NOT NULL AS two_step FROM users WHERE email=?').get(email) as { id: string; two_step: number } | undefined;
if (!user) { console.error(`There is no admin with the email address ${email}.`); process.exit(1); }

db.exec('BEGIN IMMEDIATE');
db.prepare('UPDATE users SET totp_enc=NULL, totp_on_at=NULL, totp_last_step=NULL, totp_pending=NULL, totp_pending_at=NULL, failed_logins=0, locked_until=NULL WHERE id=?').run(user.id);
for (const table of ['recovery_codes', 'login_challenges', 'sessions']) db.prepare(`DELETE FROM ${table} WHERE user_id=?`).run(user.id);
db.prepare('INSERT INTO audit_log(user_id,user_email,action,target_type,target_id,details,ip,created_at) VALUES(?,?,?,?,?,?,?,?)')
  .run(null, 'server', 'auth.two_step_off', 'user', user.id, JSON.stringify({ from: 'server command' }), null, Date.now());
db.exec('COMMIT');
console.log(user.two_step ? `Two-step login is off for ${email}. They can sign in with their password and set it up again.` : `Two-step login was already off for ${email}. Any lock on the account is gone.`);
