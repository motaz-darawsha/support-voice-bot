# Usage — @commandkit/legacy

## Verbatim package README (packages/legacy/README.md)

# ❌ DEPRECATED: This package is deprecated and will be removed in the future.

---

# `@commandkit/legacy`

Legacy command handler plugin for CommandKit.

## Installation

```sh
npm install @commandkit/legacy
```

## Usage

This package provides a commandkit plugin that enables legacy command handler.

```js
import { legacy } from '@commandkit/legacy';

export default defineConfig({
  plugins: [legacy()],
});
```

This plugin also enables HMR for legacy commands, events and validations.

## Pitfalls / troubleshooting

- `commandkit` subpath imports (e.g. `commandkit/config`, `commandkit/hooks`) resolve via the core package `exports` map — check `packages/commandkit/package.json`.
- Plugin factories return arrays/tuples of compiler+runtime plugins in several packages (ai, cache, i18n, legacy, ratelimit, workflow) — spread is not needed; pass the return value directly in `plugins: [...]` as README shows.
- `@commandkit/redis`: `RedisCache` from `@commandkit/redis` is DEPRECATED — use `@commandkit/cache/redis` (per its README).
- `@commandkit/legacy`: DEPRECATED per README — migrate to modern patterns, do not adopt for new bots.
- `@commandkit/ratelimit`: version is 0.0.0 in repo (unreleased) while others are 1.2.1 — pin explicitly.
- npm `commandkit` is 1.2.6 while repo manifests say 1.2.1 (checked 2026-11-06) — prefer npm version for installs.
