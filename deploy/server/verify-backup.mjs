// Exercise recovery against an isolated copy. Never open the live DB for writing.
import { DatabaseSync } from 'node:sqlite';
import { createWriteStream, copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'gl-restore-'));
try {
  const file = join(dir, 'restored.sqlite');
  if (process.argv[2] === '-') await pipeline(process.stdin, createWriteStream(file, { mode: 0o600 }));
  else copyFileSync(process.argv[2], file);
  const db = new DatabaseSync(file);
  try {
    const rows = db.prepare('PRAGMA integrity_check').all();
    if (rows.length !== 1 || rows[0].integrity_check !== 'ok' || db.prepare('PRAGMA foreign_key_check').get()) {
      throw new Error('Restored database failed integrity checks');
    }
    for (const table of ['bookings', 'invoices', 'journal_entries', 'payments', 'users']) {
      db.prepare('SELECT 1 FROM ' + table + ' LIMIT 1').get();
    }
    console.log('Isolated restore verified');
  } finally { db.close(); }
} finally { rmSync(dir, { recursive: true, force: true }); }
