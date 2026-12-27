# ARENA Deobfuscator

A Discord utility for Lua/Luau source recovery, including isolated Luraph VM analysis. The service also exposes an HTTP health endpoint for Render and UptimeRobot.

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
| Luraph v15.0–v15.2 | Luraph v15.0–v15.2; v14.7–v14.9 experimental | Offline Luau sandbox tracer and VM lifter |

The five static engines are fetched from source revision 4b0d30510608f747e3a6f88d9a799811aa3db189. Luraph is fetched separately from caomod2077/Deobfuscator-Luraph-V15 at source commit d941f25ccc8c6d0cd519aeaf00433dbba96c554b, with its patched Luau runtime builder pinned from ServerDeadd/Luraph-v15.1-Deobfuscator at commit 337d9563202559c092a7a9618c4ac284aceae385. The Docker image compiles the Linux binaries against its own Debian base, avoiding newer-glibc binary mismatches. Only the Luraph source, runtime, and required binaries are copied; its optional URL-fetch helper is excluded. The pinned WeAreDevs snapshot is missing its lexer token table and optional 06-proxy pass; the fetch script restores the token table and removes only that missing pass before build-time checks.

## Automatic detection

The /deobfuscate command requires a file and makes the engine option optional. Automatic detection checks known headers and wrapper signatures first. A Luraph version banner or matching VM signature selects the Luraph engine; bannerless fallback attempts remain limited to Luast, MoonVeil, and WeAreDevs. A manual engine override is available when the file family is known.

A failed engine now returns a reason category for each engine attempted instead of hiding every failure behind the same generic message. The bot does not include raw parser output or source fragments in Discord error messages.

## Files and upload sizes

- Accepted extensions: **.lua**, **.luau**, **.lus**, and **.txt**.
- ARENA no longer applies the previous fixed 2 MB upload cap.
- Discord's attachment limit, each engine's own constraints, Render memory/CPU, and the engine timeout still apply.
- Engine timeouts are set per engine: 60–120 seconds for the static analyzers and up to 240 seconds for Luraph sandbox analysis.
- Per-user cooldown: 15 seconds.
- Maximum concurrent jobs: 2.
- Uploads are streamed to temporary disk files rather than buffered entirely in memory.
- Recovered outputs are uploaded from temporary files; temporary job data is deleted after the Discord reply completes.

## Safety and recovery limits

The static engines parse uploaded source without running it. Luraph recovery is different: it runs the protected script in a separate offline Luau sandbox with emulated Roblox APIs; it does not launch Roblox or an executor. That sandbox is resource-limited and time-limited, but its output is still not guaranteed to be complete or behaviorally identical. Unsupported formats and failed recoveries are rejected rather than presented as verified source.

Only analyze code you own or are authorized to inspect. Recovered code may be incomplete or behaviorally different from the original; inspect it carefully before use.

## Render deployment

This repository is configured for a Docker Web Service. Use the Singapore region and set the health-check path to /health. Add this private environment variable in Render:

- **DISCORD_TOKEN** — your Discord bot token.

Do not commit bot tokens to the repository or share them in public messages.

UptimeRobot can monitor:

https://YOUR-SERVICE.onrender.com/health

A successful response is JSON containing the HTTP status, Discord bot state, active job count, engine count, and uptime.

## Local development

Requires Node.js 20+, Python 3.10+, Git, util-linux (`prlimit`), CMake, and a C++ compiler. The Docker image builds the pinned Luraph Luau runtime against the current base image.

~~~sh
npm install
bash ./scripts/fetch-engines.sh ./engines
python3 ./engines/Luraph-Deobfuscator/build_luau.py --portable --jobs 2
DISCORD_TOKEN=your_token npm start
~~~

Run source checks and unit tests with:

~~~sh
npm run check
npm test
~~~