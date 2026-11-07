---
name: commandkit-ratelimit
description: CommandKit plugin that provides advanced rate limiting. Use when building, configuring, or debugging the @commandkit/ratelimit package for CommandKit Discord bots — installs, plugins, APIs, configuration, and examples. Load this skill for commandkit-ratelimit tasks; load commandkit (core) first for framework basics.
---

# commandkit-ratelimit — @commandkit/ratelimit

Source-grounded skill for `@commandkit/ratelimit` v0.0.0 from https://github.com/neplexlabs/commandkit (packages/ratelimit/).
Generated 2026-11-06 from source + package README + upstream skills in repo. Source code is authoritative; docs at https://commandkit.dev are authoritative for intended usage. Discrepancies are listed in references/usage.md.

## When to use

- User mentions `@commandkit/ratelimit`, commandkit-ratelimit, or the feature: CommandKit plugin that provides advanced rate limiting
- Adding/configuring this plugin to a CommandKit bot (config: `commandkit.config.ts`, app: `src/app.ts`, commands: `src/app/commands/**`, events: `src/app/events/**` — see core `commandkit` skill)

## Install

```bash
npm install @commandkit/ratelimit
```

Core peer: `commandkit` must be installed with a scaffolded bot (`npm create commandkit` / `npx create-commandkit@latest`).

## Setup (from package README)

```ts
bash
npm install @commandkit/ratelimit

```

## Public API (extracted from src — full list in references/api.md)

- `$ckitirl`
- `DEFAULT_KEY_PREFIX`
- `DEFAULT_LIMITER`
- `DurationLike`
- `FallbackRateLimitStorage`
- `FallbackRateLimitStorageOptions`
- `FixedWindowAlgorithm`
- `FixedWindowConsumeResult`
- `LeakyBucketAlgorithm`
- `MemoryRateLimitStorage`
- `RATELIMIT_STORE_KEY`
- `RATE_LIMIT_ALGORITHMS`
- `RATE_LIMIT_EXEMPTION_SCOPES`
- `RATE_LIMIT_SCOPES`
- `RateLimitAlgorithm`
- `RateLimitAlgorithmType`
- `RateLimitBypassOptions`
- `RateLimitCommandConfig`
- `RateLimitConsumeOutput`
- `RateLimitEngine`
- `RateLimitError`
- `RateLimitExemptionGrantParams`
- `RateLimitExemptionInfo`
- `RateLimitExemptionListParams`
- `RateLimitExemptionRevokeParams`
  ... and 54 more — see references/api.md

## References

- [references/api.md](references/api.md) — every exported symbol extracted from `packages/ratelimit/src`
- [references/usage.md](references/usage.md) — verbatim README usage, config, pitfalls, troubleshooting
- [references/upstream/](references/upstream/) — upstream CommandKit skill files copied from repo `skills/commandkit-ratelimit/` (MIT, neplexlabs) for depth
- [examples/](examples/) — minimal example adapted from README/test-bot

## Rules

- Never invent exports: only use symbols in references/api.md or upstream references.
- Preserve CommandKit conventions (hierarchical `[command]`/`{group}`/`(category)`, `+global-middleware.ts`, `commandkit.config.ts`).
- Validate: `pnpm build`, `pnpm check-types` from repo root; for apps `pnpm --filter test-bot build`.
