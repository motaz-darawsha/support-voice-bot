# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.1] - 2026-11-29

Repository hygiene and documentation release. No runtime behaviour changes.

### Changed
- **README rewritten** with badges, architecture diagram, tech stack, full
  configuration and command reference, scripts, deployment and contributing
  sections.
- Version bumped to `1.0.1`; lockfile metadata aligned with `package.json`.

### Removed
- **AI agent instructions (`AGENTS.md`)** removed from the published tree; agent
  tooling paths (`.agents/`, `.opencode/`, `AGENTS.md`, `CLAUDE.md`, `specs/`)
  are now ignored by git.

## [1.0.0] - 2026-11-16

Refreshed **initial stable release** of the Discord Support Voice Bot — a
multi-guild bot that monitors a configured voice channel, announces arrivals and
plays a configured audio clip in batched rounds, with per-guild isolation and
SQLite persistence.

### Added
- **Monitored voice channel playback:** when members join the configured channel,
  arrivals are grouped into rounds and a single audio clip is played per batch
  (configurable delay, default 1.75s). Playback is not interrupted or restarted
  by members who join mid-round.
- **Server-wide audio cooldown:** per-guild cooldown configured in Discord
  (`/config cooldown`, `server`/`member`, seconds). The window is anchored to the
  moment audio starts (never before), so the bot does not join voice for a member
  who cannot hear it yet; leaving/re-entering does not extend it. Cooldown can be
  cleared with `/config reset`.
- **Notifications (Components V2):** every valid human arrival is announced
  independently (configurable notification channel/role), even while the audio
  cooldown is active.
- **Queue & options:** bounded, deterministic per-guild member queue (current +
  pending capacity), optional **Still-in-Voice** (stay connected while the
  channel is empty), and configurable playback/limits.
- **Voice connection recovery:** bounded exponential backoff with jitter per
  guild; automatic rejoin on voice-server moves/drops.
- **Guild setup & management:** `/setup` and `/edit` to choose the voice channel
  and upload/replace the audio clip; `/notify` (channel/role/status/reset) and
  `/config` (status/stay/cooldown/reset) for per-guild settings; `/ping` and
  `/help` for status and command listing.
- **Hardened media pipeline:** uploads validated (FFprobe), FFmpeg/FFprobe run
  via argument arrays (no shell) with timeouts and concurrency limits; sanitized
  stderr and bounded processing.
- **Persistence & isolation:** per-guild state persisted in SQLite
  (better-sqlite3); engines, queues, connections and cooldowns are isolated per
  guild.
- **Security & permissions:** command permissions enforced via CommandKit
  metadata and re-checked server-side before side effects (`default_member_permissions`
  treated as UI hint only). Secrets are read from the environment (`.env`,
  example provided) and redacted from logs.
- **Quality & tooling:** TypeScript, CommandKit + discord.js +
  @discordjs/voice, ESLint/Prettier, Vitest test suites (unit/integration/
  security) and a `verify` script (typecheck, lint, format check, test, build).

[1.0.0]: https://github.com/motaz-darawsha/discord-support-voice-bot/releases/tag/v1.0.0
