'use strict';
// Writes a consistent copy of the game database, safe to run while the server is up.
//   npm run backup                 -> backups/mafia-YYYY-MM-DD-HHMM.db
//   npm run backup -- /some/dir    -> /some/dir/mafia-....db
const path = require('node:path');
const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');

const dbFile = process.env.DB_FILE || path.join(__dirname, '..', 'data', 'mafia.db');
const dir = process.argv[2] || process.env.BACKUP_DIR || path.join(__dirname, '..', 'backups');
if (!fs.existsSync(dbFile)) {
  console.error(`No database at ${dbFile}`);
  process.exit(1);
}
fs.mkdirSync(dir, { recursive: true });
const stamp = new Date().toISOString().slice(0, 16).replace('T', '-').replace(':', '');
const out = path.join(dir, `mafia-${stamp}.db`);
const db = new DatabaseSync(dbFile);
db.exec('PRAGMA busy_timeout = 5000');
db.prepare('VACUUM INTO ?').run(out);
db.close();
console.log(`Backed up ${dbFile} to ${out}`);
