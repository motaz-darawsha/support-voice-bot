# Discord Support Voice Bot

[![Version](https://img.shields.io/badge/version-1.0.1-blue.svg)](CHANGELOG.md)
[![Node.js](https://img.shields.io/badge/node-%3E%3D24-brightgreen.svg)](https://nodejs.org)
[![License: MIT](https://img.shields.io/badge/license-MIT-yellow.svg)](LICENSE)
[![CI](https://img.shields.io/badge/CI-typecheck%20%C2%B7%20lint%20%C2%B7%20test%20%C2%B7%20build-informational.svg)](.github/workflows/ci.yml)

A multi-guild Discord bot for support voice channels. When a member joins a
monitored voice channel, the bot announces the arrival and plays a configured
audio clip for everyone who arrived together — with batched playback, a
per-guild cooldown, a bounded queue, optional Still-in-Voice and automatic voice
recovery. State is persisted per guild in SQLite.

- **Status:** stable, `v1.0.1`
- **Stack:** TypeScript, discord.js 14, @discordjs/voice, CommandKit 1.2,
  SQLite (better-sqlite3), FFmpeg/FFprobe
- **License:** [MIT](LICENSE) · **Changelog:** [CHANGELOG.md](CHANGELOG.md)

## Contents

- [Features](#features)
- [How it works](#how-it-works)
- [Architecture](#architecture)
- [Tech stack](#tech-stack)
- [Requirements](#requirements)
- [Getting started](#getting-started)
- [Configuration](#configuration)
- [Commands](#commands)
- [Scripts](#scripts)
- [Project layout](#project-layout)
- [Testing](#testing)
- [Deployment](#deployment)
- [Security notes](#security-notes)
- [Contributing](#contributing)
- [License](#license)

## Features

- **Playback per round, never interrupted** — a member joining while audio plays
  does not cut or restart it. Late arrivals wait for the next round.
- **Batched playback** — arrivals are grouped and one clip is played per batch
  after a configurable delay (**1.75 s** by default, `PLAYBACK_DELAY_MS`).
- **Independent notifications** — every valid human arrival is announced, even
  while the audio cooldown is active (Components V2 messages to a configured
  channel/role).
- **Server-wide cooldown** — one window per server, set with `/config cooldown`.
  It is anchored to the moment audio starts (never before), so the bot never
  joins voice for a member who cannot hear it yet. Leaving and re-entering never
  restarts or extends it. A guild that has never configured a cooldown does not
  play audio (no silent default).
- **Still-in-Voice** — optionally stay connected while the channel is empty.
- **Bounded queue** — capacity counts members (current + pending); a full queue
  is rejected deterministically without affecting notifications.
- **Voice recovery** — bounded exponential backoff with jitter, per guild. A
  voice-server move (`4014`) or a drop rejoins automatically.
- **Multi-guild isolation** — every engine, queue, connection and cooldown is
  guild-scoped and persisted in SQLite.
- **Hardened media pipeline** — uploads validated with FFprobe; FFmpeg invoked
  via argument arrays (no shell) with timeouts, concurrency limits and sanitized
  stderr.

## How it works

1. `/setup` stores the monitored voice channel and the uploaded audio clip for
   the guild (validated and processed). `/edit` changes the channel and/or
   replaces the audio.
2. A member joins the monitored channel: the bot records the arrival, posts a
   notification (if configured), and queues the member for the next playback
   round (subject to cooldown and queue capacity).
3. After the batch delay, the bot plays the clip once for the grouped arrivals.
   The cooldown window (if enabled) opens when playback starts.
4. Settings (channel/role, stay, cooldown) and per-guild state are persisted in
   SQLite, so behaviour survives restarts.

## Architecture

```text
Discord gateway  ──►  src/app (CommandKit, discord.js events)
                          │
                          ▼
                      core/  per-guild engines
                      ├── batch + serial queues
                      ├── cooldown & backoff
                      ├── voice connection controller
                      └── notifications (Components V2)
                          │
                          ▼
                      services/  process-wide integrations
                      ├── SQLite (better-sqlite3) — per-guild state
                      ├── media pipeline (FFmpeg/FFprobe)
                      └── storage (uploads, validation)
```

| Area | Role |
|---|---|
| `src/app` | Bootstrap, Discord client, command tree, gateway events, guild settings registry. |
| `src/core` | Per-guild runtime: batched/serial queues, cooldown, backoff, voice controller, notifications, audio playback. |
| `src/services` | Process-wide integrations: database/repositories, storage, media download/convert/inspect, permissions, setup. |
| `src/config` | Zod-validated environment (`src/config/env.ts`). |
| `src/utils` | Errors, logger (pino), Components V2 helpers. |

**Why this shape:** all mutable state is guild-scoped and lives in one place
(SQLite), so a restart never loses a guild's configuration and one guild's
traffic cannot starve another's queue.

## Tech stack

| Layer | Technology |
|---|---|
| Runtime | Node.js 24+, TypeScript 6 |
| Discord | discord.js 14, @discordjs/voice 0.19, CommandKit 1.2 |
| Media | FFmpeg / FFprobe, @discordjs/opus |
| Persistence | SQLite (better-sqlite3) |
| Config & logging | Zod 4, pino |
| Testing | Vitest (unit/integration/security), v8 coverage |
| Tooling | ESLint 10, Prettier, GitHub Actions |

## Requirements

- **Node.js** `>= 24` (see `engines` in [`package.json`](package.json))
- **npm**
- **FFmpeg** and **FFprobe** on `PATH` (or configured via env)
- A **Discord application** with a bot token and the `Guilds`,
  `GuildVoiceStates` and `GuildMembers` gateway intents enabled

## Getting started

```bash
# 1. Install dependencies
npm install

# 2. Create your environment file and fill it in (never commit .env)
cp .env.example .env
# (optional helper) ./setup-env.sh

# 3. Build and run
npm run build
npm start          # or: npm run dev
```

Fill in at least `DISCORD_TOKEN`. See [`.env.example`](.env.example) for all
supported variables. The audio cooldown is configured in Discord with
`/config cooldown`, not through the environment.

Then, in the server:

1. `/setup` — pick the voice channel and upload the audio (e.g. Ogg/Opus).
2. `/config cooldown scope:server seconds:5` — enable the cooldown.
3. Optional: `/notify channel`, `/notify role`, `/config stay`.

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `DISCORD_TOKEN` | — | **Required.** Bot token (redacted in logs) |
| `DISCORD_CLIENT_ID` | — | Application id, for tooling and diagnostics |
| `COMMAND_GUILD_IDS` | — | Register commands in these guilds only (comma-separated) |
| `LOG_LEVEL` | `info` | `fatal` … `trace`, or `silent` |
| `LOG_PRETTY` | `false` | Human-readable console output (`false` = JSON) |
| `LOG_DIR` | `./logs` | Log directory |
| `DATA_DIR` | `./data` | Data root (database and stored audio) |
| `DATABASE_PATH` | `$DATA_DIR/database/bot.sqlite` | SQLite database path |
| `MAX_AUDIO_FILE_BYTES` | `26214400` | Maximum accepted upload size (bytes) |
| `MAX_AUDIO_DURATION_SECONDS` | `600` | Maximum accepted audio duration (seconds) |
| `QUEUE_MAX_QUEUED_MEMBERS` | `25` | Members queued per guild (current + waiting) |
| `PLAYBACK_DELAY_MS` | `1750` | Delay before a batch starts playing |
| `FFMPEG_PATH` / `FFPROBE_PATH` | `ffmpeg` / `ffprobe` | Media binaries |
| `FFMPEG_TIMEOUT_MS` | `30000` | Media processing timeout |
| `FFMPEG_CONCURRENCY` | `2` | Simultaneous FFmpeg/FFprobe processes (1–8) |
| `FFMPEG_RUN_AS` | — | Optional OS user for media subprocesses (requires root) |
| `HTTP_TIMEOUT_MS` | `30000` | Attachment download timeout |
| `SHUTDOWN_TIMEOUT_MS` | `15000` | Graceful shutdown timeout |

## Commands

| Command | Permission | Description |
| --- | --- | --- |
| `/setup` | Manage Server | Choose the voice channel and upload the audio clip |
| `/edit` | Manage Server | Change the channel and/or replace the audio |
| `/ping` | everyone | Latency and uptime |
| `/help` | everyone | List every command and its permission |
| `/notify channel <channel>` | Manage Server | Notification text channel |
| `/notify role <role>` | Manage Server | Role mentioned in notifications |
| `/notify status` | Manage Server | Show notification settings |
| `/notify reset` | Manage Server | Clear channel/role and disable notifications |
| `/config status` | Manage Server | Read-only configuration overview |
| `/config stay [enabled]` | Manage Server | Stay connected while empty (defaults to `true`) |
| `/config cooldown <scope> <seconds>` | Manage Server | Audio cooldown (`server`/`member`, `0` = off) |
| `/config reset` | Manage Server | Clear the running cooldown so the next join plays |
| `/clear setup` | Manage Server | Permanently clear the guild's stored setup and data |

Permissions are enforced twice: CommandKit's native permission middleware
(`metadata.userPermissions`) and a server-side re-check immediately before any
side effect. `default_member_permissions` is only a UI hint.

## Scripts

| Script | Purpose |
|---|---|
| `npm run dev` | CommandKit dev server with hot reload |
| `npm run build` | Build for production |
| `npm start` | Run the built bot |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run lint` | ESLint |
| `npm run format:check` | Prettier check |
| `npm test` | All Vitest suites |
| `npm run test:unit` / `test:integration` / `test:security` | Targeted suites |
| `npm run test:coverage` | Coverage report |
| `npm run audit` | `npm audit --audit-level=high` |
| `npm run verify` | typecheck → lint → format → test → build |

## Project layout

```text
src/
  app.ts                     CommandKit entry point
  app/                       Service bootstrap, client, command tree, events
    commands/                /setup, /edit, /ping, /help, /config, /notify, /clear (+ _kit)
    events/                  Gateway event handlers
  config/env.ts              Zod-validated environment
  constants/                 Tunables and policy constants
  core/                      Per-guild runtime (queue, voice, notifications, recovery)
  services/                  Process-wide integrations (db, storage, media, setup)
  types/                     Shared domain types
  utils/                     Errors, logger, Components V2 helpers
tests/                       Unit, integration and security suites
.github/workflows/ci.yml     CI (typecheck, lint, format, test, build, audit)
```

## Testing

```bash
npm test                  # unit + integration + security
npm run test:coverage     # with v8 coverage
npm run verify            # full gate (typecheck → lint → format → test → build)
```

- **Real dependencies where applicable:** queue/cooldown/backoff logic, SQLite
  persistence, FFmpeg/FFprobe conversion and inspection, storage validation,
  command discovery and permission metadata.
- **Mocked:** Discord gateway events, voice connections and REST calls (no live
  bot session in CI).
- **Requires real credentials/environment:** end-to-end behaviour in a live
  Discord server, real voice playback and actual notification delivery.

## Deployment

The bot is a single long-running Node.js process:

1. Build once (`npm ci && npm run build`) on the server.
2. Keep `.env` on the server only; ensure `data/` and `logs/` are writable and
   backed up (the SQLite database lives there).
3. Run it as a **systemd** service (`ExecStart=npm start`) so it restarts on
   failure and survives reboot.
4. Release a new version by checking out a tag, rebuilding and restarting the
   service.

## Security notes

- **Do not commit secrets or runtime data:** `.env`, tokens/credentials, the
  SQLite database and stored audio under `data/`, logs, or local tooling state.
  The repository includes [`.env.example`](.env.example) with placeholders only.
- **Least trust at the boundary:** uploads are validated, media processing is
  bounded and constrained, and privileged command actions are permission-checked
  server-side before any side effect.
- **Secrets redacted:** tokens never appear in logs.

## Contributing

Issues and pull requests are welcome. Before opening a PR:

1. Run `npm run verify` (typecheck, lint, format, tests, build).
2. Keep changes focused and match the existing conventions.
3. Never include secrets, credentials or runtime data.

## License

Released under the [MIT License](LICENSE). Copyright © 2026 Motaz Darawsha.
