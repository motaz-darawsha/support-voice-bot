# Usage — @commandkit/ratelimit

## Verbatim package README (packages/ratelimit/README.md)

# @commandkit/ratelimit

`@commandkit/ratelimit` is the official CommandKit plugin for advanced rate limiting. It provides multi-window policies, role overrides, queueing, exemptions, and multiple algorithms while keeping command handlers lean.

The `ratelimit()` factory returns two plugins in order: the compiler plugin for the "use ratelimit" directive and the runtime plugin that enforces limits. Runtime options must be configured before the runtime plugin activates.

## Table of contents

1. [Installation](#installation)
2. [Setup](#setup)
3. [Runtime configuration lifecycle](#runtime-configuration-lifecycle)
4. [Basic usage](#basic-usage)
5. [Configuration reference](#configuration-reference)
6. [Limiter resolution and role strategy](#limiter-resolution-and-role-strategy)
7. [Scopes and keying](#scopes-and-keying)
8. [Algorithms](#algorithms)
9. [Storage](#storage)
10. [Queue mode](#queue-mode)
11. [Violations and escalation](#violations-and-escalation)
12. [Bypass and exemptions](#bypass-and-exemptions)
13. [Responses, hooks, and events](#responses-hooks-and-events)
14. [Resets and HMR](#resets-and-hmr)
15. [Directive: `use ratelimit`](#directive-use-ratelimit)
16. [Defaults and edge cases](#defaults-and-edge-cases)
17. [Duration parsing](#duration-parsing)
18. [Exports](#exports)

## Installation

Install the ratelimit plugin to get started:

```bash
npm install @commandkit/ratelimit
```

## Setup

Add the ratelimit plugin to your CommandKit configuration and define a runtime config file.

### Quick start

Create an auto-loaded runtime config file (for example `ratelimit.ts`) and configure the default limiter:

```ts
// ratelimit.ts
import { configureRatelimit } from '@commandkit/ratelimit';

configureRatelimit({
  defaultLimiter: {
    maxRequests: 5,
    interval: '1m',
    scope: 'user',
    algorithm: 'fixed-window',
  },
});
```

Register the plugin in your config:

```ts
// commandkit.config.ts
import { defineConfig } from 'commandkit';
import { ratelimit } from '@commandkit/ratelimit';

export default defineConfig({
  plugins: [ratelimit()],
});
```

The runtime plugin auto-loads `ratelimit.ts` or `ratelimit.js` on startup before commands execute.

## Runtime configuration lifecycle

### Runtime lifecycle diagram

```mermaid
graph TD
    A[App startup] --> B[Auto-load ratelimit.ts/js]
    B --> C["configureRatelimit()"]
    C --> D["Runtime plugin activate()"]
    D --> E[Resolve storage]
    E --> F[Resolve limiter config]
    F --> G[Consume algorithm]
    G --> H[Aggregate result]
    H --> I[Default response / hooks / events]
```

### `configureRatelimit` is required

`RateLimitPlugin.activate()` throws if `configureRatelimit()` was not called. This is enforced to avoid silently running without your intended defaults.

### How configuration is stored

`configureRatelimit()` merges your config into an in-memory object and sets the configured flag. `getRateLimitConfig()` returns the current object, and `isRateLimitConfigured()` returns whether initialization has happened. If a runtime context is already active, `configureRatelimit()` updates it immediately.

### Runtime storage selection

Storage is resolved in this order:

| Order | Source                     | Notes                                                                           |
| ----- | -------------------------- | ------------------------------------------------------------------------------- |
| 1     | Limiter `storage` override | `RateLimitLimiterConfig.storage` for the command being executed.                |
| 2     | Plugin `storage` option    | `RateLimitPluginOptions.storage`.                                               |
| 3     | Process default            | Set via `setRateLimitStorage()` or `setDriver()`.                               |
| 4     | Default memory storage     | Used unless `initializeDefaultStorage` or `initializeDefaultDriver` is `false`. |

If no storage is resolved and defaults are disabled, the plugin logs once and stores an empty result without limiting.

### Runtime helpers

These helpers are process-wide:

| Helper                    | Purpose                                                    |
| ------------------------- | ---------------------------------------------------------- |
| `configureRatelimit`      | Set runtime options and update active runtime state.       |
| `getRateLimitConfig`      | Read the merged in-memory runtime config.                  |
| `isRateLimitConfigured`   | Check whether `configureRatelimit()` was called.           |
| `setRateLimitStorage`     | Set the default storage for the process.                   |
| `getRateLimitStorage`     | Get the process default storage (or `null`).               |
| `setDriver` / `getDriver` | Aliases for `setRateLimitStorage` / `getRateLimitStorage`. |
| `setRateLimitRuntime`     | Set the active runtime context for APIs and directives.    |
| `getRateLimitRuntime`     | Get the active runtime context (or `null`).                |

## Basic usage

Use command metadata or the `use ratelimit` directive to enable rate limiting.
This section focuses on command metadata; see the directive section for
function-level usage.

### Command metadata and enablement

Enable rate limiting by setting `metadata.ratelimit`:

```ts
export const metadata = {
  ratelimit: {
    maxRequests: 3,
    interval: '10s',
    scope: 'user',
    algorithm: 'sliding-window',
  },
};
```

`metadata.ratelimit` can be one of:

| Value                    | Meaning                                            |
| ------------------------ | -------------------------------------------------- |
| `false` or `undefined`   | Plugin does nothing for this command.              |
| `true`                   | Enable rate limiting using resolved defaults.      |
| `RateLimitCommandConfig` | Enable rate limiting with command-level overrides. |

If `env.context` is missing in the execution environment, the plugin skips rate limiting.

### Named limiter example

```ts
configureRatelimit({
  limiters: {
    heavy: { maxRequests: 1, interval: '10s', algorithm: 'fixed-window' },
  },
});
```

```ts
export const metadata = {
  ratelimit: {
    limiter: 'heavy',
    scope: 'user',
  },
};
```

## Configuration reference

### RateLimitPluginOptions

| Field                      | Type                                     | Default or resolution        | Notes                                                          |
| -------------------------- | ---------------------------------------- | ---------------------------- | -------------------------------------------------------------- |
| `defaultLimiter`           | `RateLimitLimiterConfig`                 | `DEFAULT_LIMITER` when unset | Base limiter for all commands and directives.                  |
| `limiters`                 | `Record<string, RateLimitLimiterConfig>` | `undefined`                  | Named limiter presets.                                         |
| `storage`                  | `RateLimitStorageConfig`                 | `undefined`                  | Resolved before default storage.                               |
| `keyPrefix`                | `string`                                 | `undefined`                  | Prepended before `rl:`.                                        |
| `keyResolver`              | `RateLimitKeyResolver`                   | `undefined`                  | Used for `custom` scope when the limiter does not override it. |
| `bypass`                   | `RateLimitBypassOptions`                 | `undefined`                  | Permanent allowlists and optional check.                       |
| `hooks`                    | `RateLimitHooks`                         | `undefined`                  | Lifecycle callbacks.                                           |
| `onRateLimited`            | `RateLimitResponseHandler`               | `undefined`                  | Overrides default reply.                                       |
| `queue`                    | `RateLimitQueueOptions`                  | `undefined`                  | If any queue config exists, `enabled` defaults to `true`.      |
| `roleLimits`               | `Record<string, RateLimitLimiterConfig>` | `undefined`                  | Base role limits.                                              |
| `roleLimitStrategy`        | `RateLimitRoleLimitStrategy`             | `highest` when resolving     | Used when multiple roles match.                                |
| `initializeDefaultStorage` | `boolean`                                | `true`                       | Disable to prevent memory fallback.                            |
| `initializeDefaultDriver`  | `boolean`                                | `true`                       | Alias for `initializeDefaultStorage`.                          |

### RateLimitLimiterConfig

| Field               | Type                                     | Default or resolution                | Notes                                            |
| ------------------- | ---------------------------------------- | ------------------------------------ | ------------------------------------------------ |
| `maxRequests`       | `number`                                 | `10` when missing or `<= 0`          | Used by fixed and sliding windows.               |
| `interval`          | `DurationLike`                           | `60s` when missing or invalid        | Parsed and clamped to `>= 1ms`.                  |
| `scope`             | `RateLimitScope` or `RateLimitScope[]`   | `user`                               | Arrays are deduplicated.                         |
| `algorithm`         | `RateLimitAlgorithmType`                 | `fixed-window`                       | Unknown values fall back to fixed-window.        |
| `burst`             | `number`                                 | `maxRequests` when missing or `<= 0` | Capacity for token or leaky buckets.             |
| `refillRate`        | `number`                                 | `maxRequests / intervalSeconds`      | Must be `> 0` for token bucket.                  |
| `leakRate`          | `number`                                 | `maxRequests / intervalSeconds`      | Must be `> 0` for leaky bucket.                  |
| `keyResolver`       | `RateLimitKeyResolver`                   | `undefined`                          | Used only for `custom` scope.                    |
| `keyPrefix`         | `string`                                 | `undefined`                          | Overrides plugin prefix for this limiter.        |
| `storage`           | `RateLimitStorageConfig`                 | `undefined`                          | Overrides storage for this limiter.              |
| `violations`        | `ViolationOptions`                       | `undefined`                          | Enables escalation unless `escalate` is `false`. |
| `queue`             | `RateLimitQueueOptions`                  | `undefined`                          | Overrides queue settings at this layer.          |
| `windows`           | `RateLimitWindowConfig[]`                | `undefined`                          | Enables multi-window behavior.                   |
| `roleLimits`        | `Record<string, RateLimitLimiterConfig>` | `undefined`                          | Role overrides at this layer.                    |
| `roleLimitStrategy` | `RateLimitRoleLimitStrategy`             | `highest` when resolving             | Used when role limits match.                     |

### RateLimitWindowConfig

| Field         | Type                     | Default or resolution      | Notes                                   |
| ------------- | ------------------------ | -------------------------- | --------------------------------------- |
| `id`          | `string`                 | `w1`, `w2`, ...            | Auto-generated if empty or missing.     |
| `maxRequests` | `number`                 | Inherits from base limiter | Applies only to this window.            |
| `interval`    | `DurationLike`           | Inherits from base limiter | Parsed like the base limiter.           |
| `algorithm`   | `RateLimitAlgorithmType` | Inherits from base limiter | Usually keep consistent across windows. |
| `burst`       | `number`                 | Inherits from base limiter | Used for token or leaky buckets.        |
| `refillRate`  | `number`                 | Inherits from base limiter | Must be `> 0` for token bucket.         |
| `leakRate`    | `number`                 | Inherits from base limiter | Must be `> 0` for leaky bucket.         |
| `violations`  | `ViolationOptions`       | Inherits from base limiter | Overrides escalation for this window.   |

### RateLimitQueueOptions

| Field              | Type           | Default or resolution               | Notes                               |
| ------------------ | -------------- | ----------------------------------- | ----------------------------------- |
| `enabled`          | `boolean`      | `true` when any queue config exists | Otherwise `false`.                  |
| `maxSize`          | `number`       | `3` and clamped to `>= 1`           | Queue size is pending plus running. |
| `timeout`          | `DurationLike` | `30s` and clamped to `>= 1ms`       | Per queued task.                    |
| `deferInteraction` | `boolean`      | `true` unless explicitly `false`    | Only used for interactions.         |
| `ephemeral`        | `boolean`      | `true` unless explicitly `false`    | Applies to deferred replies.        |
| `concurrency`      | `number`       | `1` and clamped to `>= 1`           | Per queue key.                      |

### ViolationOptions

| Field                  | Type           | Default or resolution           | Notes                                       |
| ---------------------- | -------------- | ------------------------------- | ------------------------------------------- |
| `escalate`             | `boolean`      | `true` when `violations` is set | Set `false` to disable escalation.          |
| `maxViolations`        | `number`       | `5`                             | Maximum escalation steps.                   |
| `escalationMultiplier` | `number`       | `2`                             | Multiplies cooldown per repeated violation. |
| `resetAfter`           | `DurationLike` | `1h`                            | TTL for violation state.                    |

### RateLimitCommandConfig

`RateLimitCommandConfig` extends `RateLimitLimiterConfig` and adds:

## Pitfalls / troubleshooting

- `commandkit` subpath imports (e.g. `commandkit/config`, `commandkit/hooks`) resolve via the core package `exports` map — check `packages/commandkit/package.json`.
- Plugin factories return arrays/tuples of compiler+runtime plugins in several packages (ai, cache, i18n, legacy, ratelimit, workflow) — spread is not needed; pass the return value directly in `plugins: [...]` as README shows.
- `@commandkit/redis`: `RedisCache` from `@commandkit/redis` is DEPRECATED — use `@commandkit/cache/redis` (per its README).
- `@commandkit/legacy`: DEPRECATED per README — migrate to modern patterns, do not adopt for new bots.
- `@commandkit/ratelimit`: version is 0.0.0 in repo (unreleased) while others are 1.2.1 — pin explicitly.
- npm `commandkit` is 1.2.6 while repo manifests say 1.2.1 (checked 2026-11-06) — prefer npm version for installs.
