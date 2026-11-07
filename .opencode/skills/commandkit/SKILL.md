---
name: commandkit
description: Beginner friendly command & event handler for Discord.js. Use when building, configuring, or debugging the commandkit package for CommandKit Discord bots — installs, plugins, APIs, configuration, and examples. Load this skill for commandkit tasks; load commandkit (core) first for framework basics.
---

# commandkit — commandkit

Source-grounded skill for `commandkit` v1.2.1 from https://github.com/neplexlabs/commandkit (packages/commandkit/).
Generated 2026-11-06 from source + package README + upstream skills in repo. Source code is authoritative; docs at https://commandkit.dev are authoritative for intended usage. Discrepancies are listed in references/usage.md.

## When to use

- User mentions `commandkit`, commandkit, or the feature: Beginner friendly command & event handler for Discord.js
- Adding/configuring this plugin to a CommandKit bot (config: `commandkit.config.ts`, app: `src/app.ts`, commands: `src/app/commands/**`, events: `src/app/events/**` — see core `commandkit` skill)

## Install

```bash
npm install commandkit
```

Scaffold: `npm create commandkit` then `commandkit dev`.

## Setup (from package README)

```ts
See references/usage.md for verbatim README usage.
```

## Public API (extracted from src — full list in references/api.md)

- `ActionRow`
- `ActionRowProps`
- `AnalyticsEngine`
- `AnalyticsEvent`
- `AnalyticsEvents`
- `AnalyticsProvider`
- `AnyCommandExecute`
- `AnyCommandKitElement`
- `AppCommand`
- `AppCommandHandler`
- `AppCommandNative`
- `AppCommandRunner`
- `AppEventsHandler`
- `AppEventsHandlerLoadedData`
- `ApplicationBuildOptions`
- `AsyncFunction`
- `AsyncQueue`
- `AsyncQueueOptions`
- `AsyncQueueTask`
- `AutocompleteCommand`
- `AutocompleteCommandContext`
- `AutocompleteCommandMiddlewareContext`
- `BootstrapFunction`
- `Button`
- `ButtonChildrenLike`
  ... and 362 more — see references/api.md

## References

- [references/api.md](references/api.md) — every exported symbol extracted from `packages/commandkit/src`
- [references/usage.md](references/usage.md) — verbatim README usage, config, pitfalls, troubleshooting
- [references/upstream/](references/upstream/) — upstream CommandKit skill files copied from repo `skills/commandkit/` (MIT, neplexlabs) for depth
- [examples/](examples/) — minimal example adapted from README/test-bot

## Rules

- Never invent exports: only use symbols in references/api.md or upstream references.
- Preserve CommandKit conventions (hierarchical `[command]`/`{group}`/`(category)`, `+global-middleware.ts`, `commandkit.config.ts`).
- Validate: `pnpm build`, `pnpm check-types` from repo root; for apps `pnpm --filter test-bot build`.
