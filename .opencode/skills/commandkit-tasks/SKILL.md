---
name: commandkit-tasks
description: Task management plugin for CommandKit. Use when building, configuring, or debugging the @commandkit/tasks package for CommandKit Discord bots — installs, plugins, APIs, configuration, and examples. Load this skill for commandkit-tasks tasks; load commandkit (core) first for framework basics.
---

# commandkit-tasks — @commandkit/tasks

Source-grounded skill for `@commandkit/tasks` v1.2.1 from https://github.com/neplexlabs/commandkit (packages/tasks/).
Generated 2026-11-06 from source + package README + upstream skills in repo. Source code is authoritative; docs at https://commandkit.dev are authoritative for intended usage. Discrepancies are listed in references/usage.md.

## When to use

- User mentions `@commandkit/tasks`, commandkit-tasks, or the feature: Task management plugin for CommandKit
- Adding/configuring this plugin to a CommandKit bot (config: `commandkit.config.ts`, app: `src/app.ts`, commands: `src/app/commands/**`, events: `src/app/events/**` — see core `commandkit` skill)

## Install

```bash
npm install @commandkit/tasks
```

Core peer: `commandkit` must be installed with a scaffolded bot (`npm create commandkit` / `npx create-commandkit@latest`).

## Setup (from package README)

```ts
bash
npm install @commandkit/tasks

```

## Public API (extracted from src — full list in references/api.md)

- `BullMQDriver`
- `PartialTaskData`
- `SQLiteDriver`
- `Task`
- `TaskContext`
- `TaskContextData`
- `TaskData`
- `TaskDefinition`
- `TaskDriver`
- `TaskDriverManager`
- `TaskExecutionData`
- `TaskRunner`
- `TaskSchedule`
- `TasksPlugin`
- `TasksPluginOptions`
- `createTask`
- `deleteTask`
- `setDriver`
- `task`
- `taskDriverManager`
- `tasks`

## References

- [references/api.md](references/api.md) — every exported symbol extracted from `packages/tasks/src`
- [references/usage.md](references/usage.md) — verbatim README usage, config, pitfalls, troubleshooting
- [references/upstream/](references/upstream/) — upstream CommandKit skill files copied from repo `skills/commandkit-tasks/` (MIT, neplexlabs) for depth
- [examples/](examples/) — minimal example adapted from README/test-bot

## Rules

- Never invent exports: only use symbols in references/api.md or upstream references.
- Preserve CommandKit conventions (hierarchical `[command]`/`{group}`/`(category)`, `+global-middleware.ts`, `commandkit.config.ts`).
- Validate: `pnpm build`, `pnpm check-types` from repo root; for apps `pnpm --filter test-bot build`.
