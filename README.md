# Arena Deobfuscator Discord Bot

A Discord slash-command bot for a curated set of static Lua/Luau source-analysis engines. It also exposes `GET /health` for Render and UptimeRobot.

## Commands
- `/deobfuscate engine:<engine> file:<upload>` — processes one `.lua`, `.luau`, or `.txt` file (maximum 2 MB).
- `/engines` — lists the included engines.
- `GET /health` — returns JSON status for monitoring.

## Included engines
- **WeAreDevs / Prometheus** — static parser and lifter for compatible formats.
- **IronVeil V1** — static decoder for IronVeil V1 only.
- **LuauVMP / MoonVeil V1.4.5** — experimental static analysis; output may be incomplete.

The engines are fetched at pinned source commit `4b0d30510608f747e3a6f88d9a799811aa3db189`. The Docker build uses sparse checkout for only these three folders. **No Luraph code is downloaded or included.**

Submitted Lua/Luau is treated as data; the bot does not execute it. Input/output sizes, process time, per-user cooldowns, temporary files, and job concurrency are bounded. Decompiled output is not guaranteed to be complete or behaviorally equivalent. Only analyze code you own or are authorized to inspect.

## Render
Create a Docker Web Service from this repository in the Singapore region. Set health-check path to `/health`, then add `DISCORD_TOKEN` as a private environment variable. UptimeRobot can monitor `https://YOUR-SERVICE.onrender.com/health`.

## Local development
Requires Node.js 20+, Python 3, Git, and a Discord bot token.

```sh
npm install
./scripts/fetch-engines.sh ./engines
DISCORD_TOKEN=your_token npm start
```

Run checks with `npm run check` and `npm test`.
