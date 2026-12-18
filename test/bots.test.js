'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { openDb } = require('../src/db');
const { createApp } = require('../src/app');
const G = require('../src/game');
const bots = require('../src/bots');

const MIN = 60 * 1000;

function setup() {
  const db = openDb(':memory:');
  const now = Date.now();
  const round = G.currentRound(db, now);
  return { db, now, round };
}

test('a round gets its AI players, spread over the cities', () => {
  const { db, now, round } = setup();
  assert.equal(bots.ensureBots(db, round, now, 6), 6);
  assert.equal(bots.ensureBots(db, round, now, 6), 0, 'no duplicates');
  const list = db.all('SELECT * FROM players WHERE is_bot = 1');
  assert.equal(list.length, 6);
  assert.equal(new Set(list.map((b) => b.name)).size, 6);
  assert.ok(new Set(list.map((b) => b.city)).size >= 5);
  assert.ok(list.every((b) => !G.isProtected(b, now)), 'bots are fair game right away');
});

test('AI players grow over a day of play and fight each other', () => {
  const { db, now, round } = setup();
  bots.ensureBots(db, round, now, G.CONFIG.bots);
  const start = db.all('SELECT * FROM players WHERE is_bot = 1').reduce((s, b) => s + G.networth(b), 0);
  for (let t = 1; t <= 24 * 60; t += 5) bots.tick(db, now + t * MIN);
  const list = db.all('SELECT * FROM players WHERE is_bot = 1');
  const end = list.reduce((s, b) => s + G.networth(b), 0);
  assert.ok(end > start * 1.5, `net worth grew from ${start} to ${end}`);
  assert.ok(db.get('SELECT COUNT(*) AS n FROM attacks').n > 0, 'they attacked');
  assert.ok(list.every((b) => b.turns >= 0 && b.cash >= 0));
  assert.equal(db.get('SELECT COUNT(*) AS n FROM events e JOIN players p ON p.id = e.player_id WHERE p.is_bot = 1').n, 0);
});

test('AI players hit a weak human in their city, who can then take revenge', () => {
  const { db, now, round } = setup();
  bots.ensureBots(db, round, now, 3);
  const killer = db.all('SELECT * FROM players WHERE is_bot = 1')[0];
  const uid = db.run("INSERT INTO users (username, pass_hash, salt, created_at) VALUES ('tony', 'x', 'y', ?)", now).lastInsertRowid;
  const me = G.createPlayer(db, round, uid, 'Tony', killer.city, now);
  G.leaveProtection(db, me, now);
  db.run('UPDATE players SET bodyguard = 0, thug = 0, cash = 60000 WHERE id = ?', me.id);
  bots.tick(db, now + MIN);
  const hits = db.all('SELECT * FROM attacks WHERE defender_id = ?', me.id);
  assert.ok(hits.length > 0, 'a bot attacked the defenceless player');
  assert.ok(db.all('SELECT * FROM events WHERE player_id = ?', me.id).some((e) => /hit you/.test(e.body)));

  const bot = db.get('SELECT * FROM players WHERE id = ?', hits[0].attacker_id);
  db.run('UPDATE players SET hitman = 300, ak47 = 300, bodyguard = 400, glock = 400 WHERE id = ?', me.id);
  assert.ok(G.isRevenge(db, db.get('SELECT * FROM players WHERE id = ?', me.id), bot, now + 2 * MIN));
});

test('AI players can be attacked and are tagged in the web app, but cannot log in or be messaged', async () => {
  const db = openDb(':memory:');
  const server = createApp(db).listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const home = await fetch(base + '/');
    assert.equal(home.status, 200);
    const bot = db.get('SELECT * FROM players WHERE is_bot = 1');
    assert.ok(bot, 'bots were created with the round');
    const botUser = db.get('SELECT * FROM users WHERE id = ?', bot.user_id);
    const login = await fetch(base + '/login', {
      method: 'POST', redirect: 'manual', body: new URLSearchParams({ username: botUser.username, password: 'x' }),
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
    });
    assert.equal(login.status, 303);
    assert.ok(!login.headers.getSetCookie().some((c) => c.startsWith('sid=')), 'no session for a bot account');

    // The first human is still the admin even though bot accounts were created first.
    const reg = await fetch(base + '/register', {
      method: 'POST', redirect: 'manual', body: new URLSearchParams({ username: 'yvo', password: 'secret1' }),
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
    });
    const sid = reg.headers.getSetCookie().find((c) => c.startsWith('sid=')).split(';')[0];
    assert.equal(db.get("SELECT is_admin FROM users WHERE username = 'yvo'").is_admin, 1);
    await fetch(base + '/join', { method: 'POST', redirect: 'manual', headers: { cookie: sid, 'content-type': 'application/x-www-form-urlencoded' }, body: 'name=Yvo&city=Chicago' });
    const players = await (await fetch(base + '/players', { headers: { cookie: sid } })).text();
    assert.match(players, /class="ai"/);
    const page = await (await fetch(base + `/player/${bot.id}`, { headers: { cookie: sid } })).text();
    assert.match(page, /is an AI player/);
    assert.doesNotMatch(page, /Send a message/);
    const me = db.get("SELECT * FROM players WHERE name = 'Yvo'");
    assert.throws(() => G.sendMessage(db, me, bot, 'hi'), /AI player/);
    const health = await fetch(base + '/healthz');
    assert.equal(await health.text(), 'ok');
  } finally {
    server.close();
  }
});

test('an old database without the AI columns is upgraded in place', () => {
  const path = require('node:path');
  const fs = require('node:fs');
  const os = require('node:os');
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'mafia-')), 'old.db');
  const { DatabaseSync } = require('node:sqlite');
  const old = new DatabaseSync(file);
  old.exec(`CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE, pass_hash TEXT NOT NULL, salt TEXT NOT NULL, is_admin INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);`);
  old.close();
  const db = openDb(file);
  assert.ok(db.all('PRAGMA table_info(users)').some((c) => c.name === 'is_bot'));
  assert.ok(db.all('PRAGMA table_info(players)').some((c) => c.name === 'is_bot'));
});
