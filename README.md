# Mafia Web

A turn-based multiplayer mafia game for the browser, made for playing with friends. It's in the style of the classic browser mafia games: build a crew, run rackets, hit your rivals, form a family, and finish the round as the richest crook in town.

## How it plays

- The game runs in **rounds** (10 days by default). Everyone starts with the same stake. When a round ends, the player with the highest net worth wins, the results go into the hall of fame, and a fresh round starts.
- **Turns** pay for almost everything. You get 10 every 10 minutes, up to 3,000 saved.
- **Collect** cash from your card dealers, hustlers and punks. **Produce** alcohol with bootleggers, and weed and coke with thugs. Your crew uses up alcohol, weed and coke while they work. Earners also want muscle around them, and muscle wants guns. A crew short on any of these earns less, and very unhappy earners quit.
- **Hire** hitmen (best attackers), thugs (all-rounders) and bodyguards (cheap defense). Arm them on the **black market** with Glocks, shotguns, Uzis and AK-47s.
- **Attack** players in your own city whose net worth is between half and four times yours:
  - A raid steals the cash they're carrying.
  - A shakedown kills their earners.
  - An armory hit steals their guns, and a drug lab hit steals their drugs.
  - A drive-by needs cars. It steals nothing but kills a lot of muscle.
- Nobody loses more than 10% of their net worth per hour to raids. Once they hit that cap, they're "maxed".
- If someone hits you, you can take **revenge** on them for 24 hours, whatever their net worth.
- Keep cash in your **safebox**, which raids can't touch. It holds up to a quarter of your net worth.
- **Travel** between five cities to reach targets, or to go home to your family.
- **Families** cost $100,000 to start, and other players ask to join. Members can't hit each other, they share a private board, and they defend 20% harder in the family's home city.
- New players get 12 hours of **protection**, which they can leave early.
- There are also **news** feeds, private **messages** and **rankings** (richest, deadliest and families).
- **AI players** (6 per round by default, marked "AI") collect, hire, arm up, travel between cities and hit whoever looks weak. They also take revenge when you hit them. There's always someone to fight, even when your friends are offline. AI players play by the same rules as everyone else, can win a round, and can't be messaged or join families.

The first account to register becomes the admin. You can also name admins with `ADMIN_USERNAMES`. The admin can end the current round and start a new one from the Admin page.

The old single-player real-time game, Turf War, is still available at `/turf-war/`.

## Hosting it on your own server

It's one small Node process and one SQLite file. There's no separate database server to set up. Pick one of the two setups below.

### With Docker

```sh
git clone https://github.com/Yvo-Matthe/Mafia-web.git && cd Mafia-web
cp .env.example .env        # optional: change settings
docker compose up -d --build
```

The game is now on port 3000. The data lives in the `mafia-data` Docker volume, so it survives restarts and updates.

- Update: `git pull && docker compose up -d --build`
- Logs: `docker compose logs -f`
- Backup: `docker compose exec mafia-web node scripts/backup.js /data/backups`, then copy it out with `docker compose cp mafia-web:/data/backups ./backups`

### Without Docker

You need Node.js 22.13 or newer. It uses Node's built-in SQLite, so nothing native needs compiling.

```sh
git clone https://github.com/Yvo-Matthe/Mafia-web.git && cd Mafia-web
npm ci --omit=dev
cp .env.example .env        # optional: change settings
npm start                   # http://localhost:3000
```

To keep it running after you log out and start it on boot, use the systemd unit in `deploy/mafia-web.service`. The steps are at the top of that file.

- Update: `git pull && npm ci --omit=dev && sudo systemctl restart mafia-web`
- Backup: `npm run backup`. This writes a consistent copy to `backups/` and is safe to run while the game is up. Put it in cron to run it every night.

### HTTPS and a domain

Put a reverse proxy in front so friends can use `https://your-domain`. With Caddy, edit the domain in `deploy/Caddyfile` and run `caddy run --config deploy/Caddyfile`. Caddy gets the certificate for you. nginx works too: proxy to `127.0.0.1:3000`. Once it's behind HTTPS, set `SECURE_COOKIES=1` in `.env`.

If you're only playing on your home network, you can skip this and share `http://<server-ip>:3000`.

### Settings

Put these in `.env` (see `.env.example`) or set them as environment variables. Restart the game after changing them. Round settings apply to the next round.

| Setting | Default | |
| --- | --- | --- |
| `PORT` / `HOST` | 3000 / 0.0.0.0 | Where it listens. |
| `DB_FILE` | `data/mafia.db` | The game database. Back it up. |
| `SECURE_COOKIES` | 0 | Set to `1` when serving over HTTPS. |
| `ADMIN_USERNAMES` | | Comma-separated usernames that get the admin page. |
| `BOTS` | 6 | AI players per round. `0` turns them off. |
| `BOT_SKILL` | 0.5 | How much of their turns AI players use, from 0 to 1. Higher is tougher. |
| `ROUND_DAYS` | 10 | Length of new rounds. |
| `TURN_INTERVAL_MIN` / `TURNS_PER_INTERVAL` | 10 / 10 | Turn income. |
| `MAX_TURNS` / `START_TURNS` | 3000 / 300 | |
| `PROTECTION_HOURS` | 12 | Protection for new players. |
| `MAX_HOURLY_LOSS` | 0.1 | Share of net worth that can be taken per hour. |
| `FAMILY_COST` / `FAMILY_MAX` | 100000 / 10 | |

`/healthz` answers `ok` for uptime checks.

## Development

```sh
npm install
npm start
npm test
```

- `server.js`: starts the server and runs the AI players once a minute.
- `src/app.js`: routes and pages (server-rendered HTML, no front-end build).
- `src/game.js`: game rules (economy, combat, families, rounds).
- `src/bots.js`: AI players.
- `src/db.js`: SQLite schema and upgrades.
- `src/views.js`: layout and the escaping HTML template helper.
- `public/`: stylesheet, plus the Turf War side game.
- `scripts/backup.js`: database backup.
- `deploy/`: systemd unit and Caddy config.
- `test/`: tests for the rules and the AI players, plus an end-to-end test where three players play through the web app.
