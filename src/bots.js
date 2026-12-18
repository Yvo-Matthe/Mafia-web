'use strict';
// AI players. They live in the same tables as everyone else and play by the same rules,
// so they can be attacked, take revenge, and show up in the rankings. The server calls
// tick() once a minute; each bot spends the turns it has built up since its last move.
const crypto = require('node:crypto');
const G = require('./game');

const NAMES = [
  'Big Paulie', 'Johnny Knuckles', 'Fat Tony', 'Vinnie the Chin', 'Sammy Two-Guns', 'Lucky Lou',
  'Nicky Scars', 'Frankie Fingers', 'Carlo the Butcher', 'Little Nicky', 'Joey Bananas', 'Tommy Guns',
  'Sal the Shark', 'Benny Blue Eyes', 'Mickey Cobra', 'Dominic Ice', 'Angelo Smoke', 'Rocco Bones',
  'Gino the Weasel', 'Eddie Spats', 'Louie Diamonds', 'Charlie Wheels', 'Ritchie Razor', 'Ralphie Mouth',
];

// How each bot likes to play. Picked from the bot's id so it stays the same all round.
const STYLES = {
  earner:  { muscleShare: 0.35, attackMargin: 2.0, attacksPerTick: 1, bankShare: 0.5 },
  hustler: { muscleShare: 0.5,  attackMargin: 1.4, attacksPerTick: 2, bankShare: 0.3 },
  killer:  { muscleShare: 0.7,  attackMargin: 1.15, attacksPerTick: 3, bankShare: 0.15 },
};
const STYLE_NAMES = Object.keys(STYLES);
const styleOf = (b) => STYLES[STYLE_NAMES[b.id % STYLE_NAMES.length]];

const TURN_RESERVE = 20;     // turns a bot keeps back for attacks and revenge
const CHUNK = 60;            // turns spent per collect

let random = Math.random;
const setRandom = (fn) => { random = fn; };
const pick = (arr) => arr[Math.floor(random() * arr.length)];

// Guarded game action: a bot that tries something the rules refuse simply skips it.
function attempt(fn) {
  try { return fn(); } catch (e) { if (e instanceof G.GameError) return null; throw e; }
}

const reload = (db, b) => db.get('SELECT * FROM players WHERE id = ?', b.id);

// ---------------------------------------------------------------------------
// Making sure the round has its bots
// ---------------------------------------------------------------------------
function botUser(db, n, now) {
  const username = `~bot${n}`;   // "~" can't be typed into the sign-up form, so no human can take it
  const u = db.get('SELECT id FROM users WHERE username = ?', username);
  if (u) return u.id;
  const salt = crypto.randomBytes(16).toString('hex');
  // A random password nobody knows, and login refuses bot accounts anyway.
  const hash = crypto.scryptSync(crypto.randomBytes(32).toString('hex'), salt, 64).toString('hex');
  return Number(db.run('INSERT INTO users (username, pass_hash, salt, is_bot, created_at) VALUES (?, ?, ?, 1, ?)', username, hash, salt, now).lastInsertRowid);
}

function ensureBots(db, round, now = Date.now(), count = G.CONFIG.bots) {
  const have = db.get('SELECT COUNT(*) AS n FROM players WHERE round_id = ? AND is_bot = 1', round.id).n;
  if (have >= count) return 0;
  const taken = new Set(db.all('SELECT name FROM players WHERE round_id = ?', round.id).map((r) => r.name.toLowerCase()));
  let added = 0;
  for (let n = 1; have + added < count && n <= count + 50; n++) {
    const userId = botUser(db, n, now);
    if (db.get('SELECT 1 FROM players WHERE round_id = ? AND user_id = ?', round.id, userId)) continue;
    let name = NAMES.find((x) => !taken.has(x.toLowerCase()));
    if (!name) name = `Wiseguy ${n}`;
    if (taken.has(name.toLowerCase())) continue;
    taken.add(name.toLowerCase());
    // Bots start spread out so every city has someone to hit.
    const city = G.CITIES[(have + added) % G.CITIES.length];
    G.createPlayer(db, round, userId, name, city, now, { bot: true });
    added++;
  }
  return added;
}

// ---------------------------------------------------------------------------
// One bot's move
// ---------------------------------------------------------------------------
function accrue(db, b, now) {
  const before = b.turns;
  G.accrueTurns(db, b, now);
  const gained = b.turns - before;
  if (gained > 0 && G.CONFIG.botSkill < 1) {
    // Bots don't play every turn perfectly; drop part of what they earned.
    const keep = Math.floor(gained * G.CONFIG.botSkill + random());
    db.run('UPDATE players SET turns = ? WHERE id = ?', Math.min(b.turns, before + keep), b.id);
  }
}

// Keep enough alcohol, weed and coke for the next stretch of work.
function stockUp(db, b, turns) {
  const ops = G.opCount(b), mus = G.muscleCount(b);
  const need = {
    alcohol: Math.ceil((ops + mus) * 0.05 * turns),
    coke: Math.ceil(ops * 0.02 * turns),
    weed: Math.ceil(mus * 0.03 * turns),
  };
  for (const k in need) {
    const short = need[k] - b[k];
    if (short <= 0) continue;
    const afford = Math.floor((b.cash * 0.5) / G.GOODS[k].price);
    const qty = Math.min(short, afford);
    if (qty > 0) attempt(() => G.buy(db, b, k, qty));
  }
}

function collect(db, b) {
  let rounds = 0;
  while (b.turns - TURN_RESERVE >= 10 && rounds++ < 20) {
    const turns = Math.min(CHUNK, b.turns - TURN_RESERVE);
    stockUp(db, b, turns);
    if (!attempt(() => G.work(db, b, 'collect', turns))) break;
  }
}

function spend(db, b, style) {
  // Bank part of the cash so raids don't wipe the bot out.
  const room = G.bankCap(b) - b.bank;
  const toBank = Math.min(room, Math.floor(b.cash * style.bankShare));
  if (toBank > 1000) attempt(() => G.deposit(db, b, toBank));

  // Hire with most of the rest, split between earners and muscle.
  const budget = Math.floor(b.cash * 0.8);
  if (budget < 2000 || b.turns < 2) return;
  const muscleBudget = budget * style.muscleShare;
  const opsBudget = budget - muscleBudget;

  const ops = budget > 40000 ? 'card_dealer' : budget > 10000 ? 'hustler' : 'punk';
  attempt(() => G.hire(db, b, ops, Math.floor(opsBudget / G.UNITS[ops].price)));

  // Muscle comes with a gun each.
  const gun = budget > 60000 ? 'uzi' : budget > 20000 ? 'shotgun' : 'glock';
  const fighter = random() < 0.6 ? 'hitman' : random() < 0.5 ? 'thug' : 'bodyguard';
  const perHead = G.UNITS[fighter].price + G.WEAPONS[gun].price;
  const heads = Math.floor(muscleBudget / perHead);
  if (heads > 0 && attempt(() => G.hire(db, b, fighter, heads))) {
    attempt(() => G.buy(db, b, gun, heads));
  }

  // Arm anyone still without a gun.
  const unarmed = G.muscleCount(b) - G.weaponCount(b);
  if (unarmed > 0) attempt(() => G.buy(db, b, 'glock', Math.min(unarmed, Math.floor(b.cash / G.WEAPONS.glock.price))));

  // Killers want cars for drive-bys.
  if (style === STYLES.killer && b.sedan + b.limo === 0 && b.cash > 30000) attempt(() => G.buy(db, b, 'sedan', 2));
}

// Rough guess at a target's defense, the same way the combat code counts it.
function defenseOf(db, t) {
  let d = G.force(t, 'def').power;
  const fam = t.family_id && db.get('SELECT city FROM families WHERE id = ?', t.family_id);
  if (fam && fam.city === t.city) d *= 1.2;
  return d;
}

function chooseKind(t) {
  const nw = Math.max(1, G.networth(t));
  if (t.cash > nw * 0.15) return 'raid';
  if (G.opCount(t) * 1000 > nw * 0.4) return 'extort';
  if (G.weaponCount(t) > 20) return 'armory';
  return 'druglab';
}

function fight(db, b, style, now) {
  const atk = G.force(b, 'atk').power;
  if (atk <= 0) return;
  const others = db.all('SELECT * FROM players WHERE round_id = ? AND city = ? AND id != ?', b.round_id, b.city, b.id);
  const options = [];
  for (const t of others) {
    if (G.isProtected(t, now)) continue;
    const revenge = G.isRevenge(db, b, t, now);
    const margin = revenge ? 1.05 : style.attackMargin;
    if (atk < defenseOf(db, t) * margin) continue;
    if (!attempt(() => G.attackCheck(db, b, t, 'raid', now)) && !revenge) continue;
    // Humans make better targets than other bots; revenge comes first.
    const score = (revenge ? 3 : 1) * (t.is_bot ? 1 : 1.5) * (0.5 + random());
    options.push({ t, score, revenge });
  }
  options.sort((x, y) => y.score - x.score);
  let done = 0;
  for (const { t, revenge } of options) {
    if (done >= style.attacksPerTick || b.turns < 5) break;
    const target = reload(db, t);
    const maxed = G.hourlyAllowance(db, target, now) <= 0;
    const kind = maxed ? 'driveby' : chooseKind(target);
    if (maxed && !(revenge && b.sedan + b.limo > 0)) continue;
    if (attempt(() => G.attack(db, b, target, kind, now))) done++;
  }
}

// Every so often, move to wherever the action is.
function maybeTravel(db, b, now) {
  if (random() > 0.03 || b.turns < 10) return;
  const counts = db.all(`SELECT city, SUM(CASE WHEN is_bot = 1 THEN 1 ELSE 2 END) AS w FROM players
    WHERE round_id = ? AND protected_until <= ? AND id != ? GROUP BY city`, b.round_id, now, b.id);
  const best = counts.sort((x, y) => y.w - x.w)[0];
  const here = counts.find((c) => c.city === b.city);
  if (best && best.city !== b.city && (!here || best.w > here.w + 1)) attempt(() => G.travel(db, b, best.city, now));
  else if (random() < 0.3) attempt(() => G.travel(db, b, pick(G.CITIES.filter((c) => c !== b.city)), now));
}

function act(db, b, now) {
  accrue(db, b, now);
  b = reload(db, b);
  const style = styleOf(b);
  fight(db, b, style, now);     // revenge and opportunistic hits first, while turns are there
  maybeTravel(db, b, now);
  collect(db, b);
  spend(db, b, style);
}

// Runs all bots for the current round. Each bot is its own transaction, so one
// failure never blocks the rest.
function tick(db, now = Date.now()) {
  const round = db.tx(() => {
    const r = G.currentRound(db, now);
    ensureBots(db, r, now);
    return r;
  });
  const bots = db.all('SELECT * FROM players WHERE round_id = ? AND is_bot = 1', round.id);
  for (const b of bots) {
    try {
      db.tx(() => act(db, reload(db, b), now));
    } catch (e) {
      console.error(`bot ${b.name} failed:`, e);
    }
  }
  // Bots don't read their news; keep it from piling up.
  db.run('DELETE FROM events WHERE player_id IN (SELECT id FROM players WHERE round_id = ? AND is_bot = 1)', round.id);
  return bots.length;
}

module.exports = { tick, ensureBots, act, setRandom, NAMES, STYLES };
