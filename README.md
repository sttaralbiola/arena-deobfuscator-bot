# ARENA Deobfuscator

A Discord slash-command bot for selected static Lua/Luau analysis engines. The service also exposes an HTTP health endpoint for Render and UptimeRobot.

## Discord commands

| Command | Description |
| --- | --- |
| `/deobfuscate` | Upload a Lua/Luau file and select its matching static engine. The output is returned as a file attachment. |
| `/engines` | View available engines and their compatibility notes. |
| `/help` | View commands, supported files, limits, and safe-use guidance. |
| `/status` | View Discord connection state, gateway latency, uptime, and active jobs. |

All bot responses use English Discord embeds.

## Included engines

- **WeAreDevs / Prometheus** — static parser and lifter for compatible formats.
- **IronVeil V1** — static decoder for IronVeil V1 only.
- **LuauVMP / MoonVeil V1.4.5** — experimental static analysis; output may be incomplete.

The engines are fetched at pinned source commit `4b0d30510608f747e3a6f88d9a799811aa3db189`. The Docker build uses sparse checkout for only these three folders. **No Luraph code is downloaded or included.**

## Limits and safety

- Accepted extensions: `.lua`, `.luau`, and `.txt`.
- Maximum input size: 2 MB.
- Maximum output size: 8 MB.
- Engine timeout: 30 seconds.
- Per-user cooldown: 15 seconds.
- Maximum concurrent jobs: 2.

Uploaded source is treated as data and is not executed by the bot. Decompiled output is not guaranteed to be complete or behaviorally equivalent. Only analyze code you own or are authorized to inspect, and review output before use.

## Render deployment

This repository is configured for a Docker Web Service. Use the Singapore region and set the health-check path to `/health`. Add the following private environment variable in Render:

- `DISCORD_TOKEN` — your Discord bot token.

Do not commit bot tokens to the repository or share them in public messages.

UptimeRobot can monitor:

`https://YOUR-SERVICE.onrender.com/health`

A successful response is JSON containing the HTTP status, Discord bot state, active job count, and uptime.

## Local development

Requires Node.js 20+, Python 3, Git, and a Discord bot token.

```sh
npm install
bash ./scripts/fetch-engines.sh ./engines
DISCORD_TOKEN=your_token npm start
```

Run source checks and unit tests with:

```sh
npm run check
npm test
```
