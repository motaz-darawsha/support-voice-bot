# Discord Support Voice Bot

A multi-guild Discord support bot. When a member joins the monitored voice
channel it posts a notification (Components V2) and plays a configured audio
clip to everyone who arrived together — with a server-wide cooldown, a bounded
FIFO queue, optional Still-in-Voice, and automatic voice-connection recovery.

Built with **TypeScript**, **discord.js 14**, **@discordjs/voice**,
**CommandKit 1.2.6**, **SQLite** (better-sqlite3) and **FFmpeg**.

## Features

- **Playback per round, never interrupted** — a member joining while the audio
  plays does not cut or restart it. Late arrivals wait for the next round.
- **Batched playback** — arrivals are grouped; one clip is played per batch
  after a configurable delay (**1.75 s** by default, `PLAYBACK_DELAY_MS`).
- **Independent notifications** — every valid human arrival is announced, even
  while the audio cooldown is active.
- **Server-wide cooldown** — one window per server, set with
  `/config cooldown`. It opens the moment the audio starts and never before, so
  the bot never joins voice for a member who cannot hear it yet. Leaving and
  re-entering never restarts or extends it.
- **Still-in-Voice** — optionally stay connected while the channel is empty.
- **Bounded queue** — the capacity counts members (current + pending); a full
  queue is rejected deterministically without affecting notifications.
- **Voice recovery** — bounded exponential backoff with jitter, per guild. A
  voice-server move (`4014`) or a drop rejoins automatically.
- **Multi-guild isolation** — every engine, queue, connection and cooldown is
  guild-scoped.
- **Hardened media pipeline** — uploads validated with FFprobe, FFmpeg invoked
  via argument arrays (no shell), timeouts, concurrency limits, sanitized stderr.

## Commands

| Command                              | Permission    | Description                                        |
| ------------------------------------ | ------------- | -------------------------------------------------- |
| `/setup`                             | Manage Server | Choose the voice channel and upload the audio clip |
| `/edit`                              | Manage Server | Change the channel and/or replace the audio        |
| `/ping`                              | everyone      | Latency and uptime                                 |
| `/help`                              | everyone      | List every command and its permission              |
| `/notify channel <channel>`          | Manage Server | Notification text channel                          |
| `/notify role <role>`                | Manage Server | Role mentioned in notifications                    |
| `/notify status`                     | Manage Server | Show notification settings                         |
| `/notify reset`                      | Manage Server | Clear channel/role and disable notifications       |
| `/config status`                     | Manage Server | Read-only configuration overview                   |
| `/config stay [enabled]`             | Manage Server | Stay connected while empty (defaults to `true`)    |
| `/config cooldown <scope> <seconds>` | Manage Server | Audio cooldown (`server`/`member`, `0` = off)      |
| `/config reset`                      | Manage Server | Clear the running cooldown so the next join plays  |

Permissions are enforced twice: CommandKit's native permission middleware
(`metadata.userPermissions`) and a server-side re-check immediately before any
side effect. `default_member_permissions` is only a UI hint.

> [!IMPORTANT]
> A guild that never ran `/config cooldown` does **not** play audio. There is no
> silent default — set `server`/`member` and a number of seconds explicitly.

## Requirements

- Node.js **>= 24**
- **FFmpeg** and **FFprobe** on `PATH` (or configured via env)
- A Discord application with a bot token and the `Guilds`, `GuildVoiceStates`
  and `GuildMembers` gateway intents enabled

## Setup

```bash
npm install
cp .env.example .env      # or: ./setup-env.sh
npm run build
npm start                 # or: npm run dev
```

Fill in at least `DISCORD_TOKEN`. See `.env.example` for every supported
variable (audio limits, concurrency, playback delay, database path, logging).
The audio cooldown is configured in Discord (`/config cooldown`), not through
the environment.

Then, in the server:

1. `/setup` — pick the voice channel and upload the audio (Ogg/Opus).
2. `/config cooldown scope:server seconds:5` — enable the cooldown.
3. Optional: `/notify channel`, `/notify role`, `/config stay`.

## Configuration

| Variable                     | Default    | Purpose                                      |
| ---------------------------- | ---------- | -------------------------------------------- |
| `DISCORD_TOKEN`              | —          | **Required.** Bot token (redacted in logs)   |
| `DISCORD_CLIENT_ID`          | —          | Application id, for tooling and diagnostics  |
| `COMMAND_GUILD_IDS`          | —          | Register commands in these guilds only       |
| `PLAYBACK_DELAY_MS`          | `1750`     | Delay before a group starts playing          |
| `QUEUE_MAX_QUEUED_MEMBERS`   | `25`       | Members queued per guild (current + waiting) |
| `MAX_AUDIO_FILE_BYTES`       | `26214400` | Maximum accepted upload size                 |
| `MAX_AUDIO_DURATION_SECONDS` | `600`      | Maximum accepted audio duration              |
| `DATA_DIR`                   | `./data`   | Data root (database and stored audio)        |
| `FFMPEG_CONCURRENCY`         | `2`        | Simultaneous FFmpeg/FFprobe processes        |
| `LOG_LEVEL`                  | `info`     | `fatal` … `trace`, or `silent`               |

## Project layout

```
src/
  app.ts                  CommandKit entry point
  app/
    app.ts                Service bootstrap (dependency graph)
    client.ts             discord.js client
    services-registry.ts  Process-wide service registry
    commands/             CommandKit command tree
      _kit/               Shared command infrastructure (not a command)
      [config]/           /config status|stay|cooldown|reset
      [notify]/           /notify channel|role|status|reset
    events/               Gateway event handlers
    notification-settings/ Shared /notify mutation helpers
  config/env.ts           Zod-validated environment
  constants/index.ts      Tunables and policy constants
  core/                   Per-guild runtime (queue, voice, notifications, recovery)
  services/               Process-wide integrations (database, storage, media, setup)
  types/                  Shared domain types
  utils/                  Errors, logger, Components V2 helpers
```

See [`AGENTS.md`](AGENTS.md) for framework conventions and contribution rules.

## Development

```bash
npm run dev            # CommandKit dev server with hot reload
npm run typecheck      # tsc --noEmit
npm run lint           # ESLint (typescript-eslint recommended-type-checked)
npm run format:check   # Prettier
npm test               # Vitest (unit, integration, security)
npm run verify         # typecheck → lint → format:check → test → build
npm run audit          # npm audit --audit-level=high
```

## Testing notes

The suite covers the batch queue, the playback engine (rounds, interruptions,
late arrivals, cooldown windows), cooldowns, serial ordering, backoff, database
persistence, the real FFmpeg media pipeline, notification formatting, storage
path-traversal defences, permission gates and abuse limits.

- **Verified with real dependencies:** queue/cooldown/backoff logic, SQLite
  persistence, FFmpeg/FFprobe conversion and inspection, storage validation,
  CommandKit command discovery and permission metadata.
- **Mocked:** Discord gateway events, voice connections and REST calls (no live
  bot session is used in CI).
- **Requires real credentials:** end-to-end behaviour in a live Discord server,
  real voice playback and actual notification delivery.

## License

[MIT](LICENSE)
