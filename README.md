# ARENA Deobfuscator

A Discord utility for static Lua/Luau source recovery. The service also exposes an HTTP health endpoint for Render and UptimeRobot.

## Discord commands

| Command | Description |
| --- | --- |
| /deobfuscate | Upload a Lua/Luau file. Engine detection is automatic unless an override is selected. |
| /engines | View engine coverage and known limitations. |
| /help | View usage, upload behavior, and queue limits. |
| /status | View Discord connection state, gateway latency, uptime, and active jobs. |

All command responses use English embeds with a restrained dark interface.

## Included engines

| Engine | Supported coverage | Processing |
| --- | --- | --- |
| WeAreDevs / Prometheus | Compatible WeAreDevs and Prometheus wrappers | Node.js static parser and VM lifter |
| IronVeil V1 | IronVeil V1 wrappers | Node.js static decoder |
| MoonVeil V1.4.5 | Selected MoonVeil VM wrappers | Python static analyzer; experimental |
| Luast V1.0.x / V1.1.3 | Tested Level 1 source-recovery paths | Python static parser and control-flow recovery |
| Hercules | VM and BytecodeEncoder payloads | Python static bytecode decompiler |

The five engines above are fetched from the pinned source revision 4b0d30510608f747e3a6f88d9a799811aa3db189. The Docker build uses sparse checkout and includes the five selected folders. The pinned WeAreDevs snapshot is missing its lexer token table and optional 06-proxy pass; the fetch script restores the token table and removes only that missing pass from the pipeline before build-time module checks. Engines that require executing submitted Lua, lack a runnable adapter, or do not have a complete source-recovery path are not included.

## Automatic detection

The /deobfuscate command requires a file and makes the engine option optional. Automatic detection checks known headers and wrapper signatures first, then tries Luast, MoonVeil, and WeAreDevs static analysis as conservative fallbacks when a wrapper banner has been removed. A manual engine override is available when the file family is known.

A failed engine now returns a reason category for each engine attempted instead of hiding every failure behind the same generic message. The bot does not include raw parser output or source fragments in Discord error messages.

## Files and upload sizes

- Accepted extensions: **.lua**, **.luau**, **.lus**, and **.txt**.
- ARENA no longer applies the previous fixed 2 MB upload cap.
- Discord's attachment limit, each engine's own constraints, Render memory/CPU, and the engine timeout still apply.
- Engine timeouts are set per engine: 60–120 seconds depending on the analyzer, so heavier static lifts are not cut off by the old 30-second limit.
- Per-user cooldown: 15 seconds.
- Maximum concurrent jobs: 2.
- Uploads are streamed to temporary disk files rather than buffered entirely in memory.
- Recovered outputs are uploaded from temporary files; temporary job data is deleted after the Discord reply completes.

## Safety and recovery limits

Uploaded source is treated as data and is not executed by the bot. This is a static-analysis tool, not a guarantee of exact source reconstruction. Unsupported formats, incomplete VM lifts, and failed recoveries are rejected rather than presented as valid source.

Only analyze code you own or are authorized to inspect. Recovered code may be incomplete or behaviorally different from the original; inspect it carefully before use.

## Render deployment

This repository is configured for a Docker Web Service. Use the Singapore region and set the health-check path to /health. Add this private environment variable in Render:

- **DISCORD_TOKEN** — your Discord bot token.

Do not commit bot tokens to the repository or share them in public messages.

UptimeRobot can monitor:

https://YOUR-SERVICE.onrender.com/health

A successful response is JSON containing the HTTP status, Discord bot state, active job count, engine count, and uptime.

## Local development

Requires Node.js 20+, Python 3, and Git. The Docker image installs Python packages required by the Luast static analyzer.

~~~sh
npm install
bash ./scripts/fetch-engines.sh ./engines
DISCORD_TOKEN=your_token npm start
~~~

Run source checks and unit tests with:

~~~sh
npm run check
npm test
~~~