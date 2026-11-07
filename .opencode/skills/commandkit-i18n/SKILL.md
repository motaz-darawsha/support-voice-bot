---
name: commandkit-i18n
description: CommandKit plugin that adds command localizations backed by i18next. Use when building, configuring, or debugging the @commandkit/i18n package for CommandKit Discord bots — installs, plugins, APIs, configuration, and examples. Load this skill for commandkit-i18n tasks; load commandkit (core) first for framework basics.
---

# commandkit-i18n — @commandkit/i18n

Source-grounded skill for `@commandkit/i18n` v1.2.1 from https://github.com/neplexlabs/commandkit (packages/i18n/).
Generated 2026-11-06 from source + package README + upstream skills in repo. Source code is authoritative; docs at https://commandkit.dev are authoritative for intended usage. Discrepancies are listed in references/usage.md.

## When to use

- User mentions `@commandkit/i18n`, commandkit-i18n, or the feature: CommandKit plugin that adds command localizations backed by i18next
- Adding/configuring this plugin to a CommandKit bot (config: `commandkit.config.ts`, app: `src/app.ts`, commands: `src/app/commands/**`, events: `src/app/events/**` — see core `commandkit` skill)

## Install

```bash
npm install @commandkit/i18n
```

Core peer: `commandkit` must be installed with a scaffolded bot (`npm create commandkit` / `npx create-commandkit@latest`).

## Setup (from package README)

```ts
sh
$ npm i @commandkit/i18n

```

## Public API (extracted from src — full list in references/api.md)

- `Awaitable`
- `BasicCommandTranslationMetadata`
- `COMMAND_METADATA_KEY`
- `CommandLocalizationContext`
- `CommandTranslation`
- `CommandTranslationMetadata`
- `DISCORD_LOCALES`
- `DynamicLocalizationModule`
- `I18nCliTemplatePlugin`
- `I18nPlugin`
- `LocalizationContext`
- `LocalizationModule`
- `LocalizationPluginOptions`
- `MESSAGE_CTX_COMMAND_METADATA_KEY`
- `USER_CTX_COMMAND_METADATA_KEY`
- `applyTranslations`
- `fetchT`
- `i18n`
- `locale`
- `useI18n`

## References

- [references/api.md](references/api.md) — every exported symbol extracted from `packages/i18n/src`
- [references/usage.md](references/usage.md) — verbatim README usage, config, pitfalls, troubleshooting
- [references/upstream/](references/upstream/) — upstream CommandKit skill files copied from repo `skills/commandkit-i18n/` (MIT, neplexlabs) for depth
- [examples/](examples/) — minimal example adapted from README/test-bot

## Rules

- Never invent exports: only use symbols in references/api.md or upstream references.
- Preserve CommandKit conventions (hierarchical `[command]`/`{group}`/`(category)`, `+global-middleware.ts`, `commandkit.config.ts`).
- Validate: `pnpm build`, `pnpm check-types` from repo root; for apps `pnpm --filter test-bot build`.
