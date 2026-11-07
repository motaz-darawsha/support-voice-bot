---
name: commandkit-legacy
description: Legacy command handler plugin for CommandKit. Use when building, configuring, or debugging the @commandkit/legacy package for CommandKit Discord bots — installs, plugins, APIs, configuration, and examples. Load this skill for commandkit-legacy tasks; load commandkit (core) first for framework basics.
---

# commandkit-legacy — @commandkit/legacy

Source-grounded skill for `@commandkit/legacy` v1.2.1 from https://github.com/neplexlabs/commandkit (packages/legacy/).
Generated 2026-11-06 from source + package README + upstream skills in repo. Source code is authoritative; docs at https://commandkit.dev are authoritative for intended usage. Discrepancies are listed in references/usage.md.

## When to use

- User mentions `@commandkit/legacy`, commandkit-legacy, or the feature: Legacy command handler plugin for CommandKit
- Adding/configuring this plugin to a CommandKit bot (config: `commandkit.config.ts`, app: `src/app.ts`, commands: `src/app/commands/**`, events: `src/app/events/**` — see core `commandkit` skill)

## Install

```bash
npm install @commandkit/legacy
```

Core peer: `commandkit` must be installed with a scaffolded bot (`npm create commandkit` / `npx create-commandkit@latest`).

## Setup (from package README)

```ts
sh
npm install @commandkit/legacy

```

## Public API (extracted from src — full list in references/api.md)

- `AutocompleteProps`
- `CommandData`
- `CommandFileData`
- `CommandObject`
- `CommandOptions`
- `CommandRunner`
- `ContextMenuCommandProps`
- `FILE_EXTENSIONS`
- `FileData`
- `LegacyCommandsCLIPlugin`
- `LegacyHandlerPlugin`
- `LegacyHandlerPluginOptions`
- `SlashCommandProps`
- `ValidationFunction`
- `ValidationFunctionData`
- `ValidationProps`
- `command`
- `data`
- `legacy`

## References

- [references/api.md](references/api.md) — every exported symbol extracted from `packages/legacy/src`
- [references/usage.md](references/usage.md) — verbatim README usage, config, pitfalls, troubleshooting
- [references/upstream/](references/upstream/) — upstream CommandKit skill files copied from repo `skills/commandkit-legacy-migration/` (MIT, neplexlabs) for depth
- [examples/](examples/) — minimal example adapted from README/test-bot

## Rules

- Never invent exports: only use symbols in references/api.md or upstream references.
- Preserve CommandKit conventions (hierarchical `[command]`/`{group}`/`(category)`, `+global-middleware.ts`, `commandkit.config.ts`).
- Validate: `pnpm build`, `pnpm check-types` from repo root; for apps `pnpm --filter test-bot build`.
