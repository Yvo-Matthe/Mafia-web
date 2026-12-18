'use strict';
const path = require('node:path');
const { openDb } = require('./src/db');
const { createApp } = require('./src/app');
const bots = require('./src/bots');
const G = require('./src/game');

const port = Number(process.env.PORT) || 3000;
const host = process.env.HOST || '0.0.0.0';
const dbFile = process.env.DB_FILE || path.join(__dirname, 'data', 'mafia.db');
const db = openDb(dbFile);
const app = createApp(db, { secureCookies: process.env.SECURE_COOKIES === '1' });

// AI players take their turns once a minute.
const runBots = () => {
  try { bots.tick(db); } catch (e) { console.error('AI tick failed:', e); }
};
if (G.CONFIG.bots > 0) {
  runBots();
  setInterval(runBots, 60 * 1000).unref();
}

const server = app.listen(port, host, () => {
  console.log(`Mafia Web running on http://localhost:${port} (database: ${dbFile}, AI players: ${G.CONFIG.bots})`);
});

// Close cleanly on stop/restart so the database isn't left mid-write.
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    server.close(() => {
      db.raw.close();
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 5000).unref();
  });
}
