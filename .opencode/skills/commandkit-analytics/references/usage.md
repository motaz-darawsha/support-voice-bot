# Usage — @commandkit/analytics

## Verbatim package README (packages/analytics/README.md)

# `@commandkit/analytics`

Analytics providers for CommandKit.

## Installation

```sh
npm install @commandkit/analytics
```

## Usage

This package provides a commandkit plugin that automatically registers the analytics provider with the commandkit instance.

### PostHog

```js
import { posthog } from '@commandkit/analytics/posthog';

export default defineConfig({
  plugins: [
    posthog({
      posthogOptions: {
        apiKey: 'YOUR_POSTHOG_API_KEY',
        options?: PostHogOptions
      }
    })
  ],
});
```

### Umami

```js
import { umami } from '@commandkit/analytics/umami';

export default defineConfig({
  plugins: [
    umami({
      umamiOptions: {
        hostUrl: 'YOUR_UMAMI_HOST_URL',
        websiteId?: 'YOUR_UMAMI_WEBSITE_ID',
        sessionId?: 'YOUR_UMAMI_SESSION_ID',
        userAgent?: 'YOUR_UMAMI_USER_AGENT',
      }
    })
  ],
});
```

### Tracking events

```js
import { track } from 'commandkit/analytics';

await track({
  name: 'YOUR_EVENT_NAME',
  id?: 'YOUR_UNIQUE_ID',
  data: {...}
});
```

### Disabling analytics per-request scope

The `noAnalytics` function can be used to disable analytics for a specific request. This can be useful if you want to disable analytics for a specific user or guild, etc.

```js
import { noAnalytics } from 'commandkit/analytics';

// call inside command or event or middlewares
if (someCondition) {
  noAnalytics();
}
```

## Pitfalls / troubleshooting

- `commandkit` subpath imports (e.g. `commandkit/config`, `commandkit/hooks`) resolve via the core package `exports` map — check `packages/commandkit/package.json`.
- Plugin factories return arrays/tuples of compiler+runtime plugins in several packages (ai, cache, i18n, legacy, ratelimit, workflow) — spread is not needed; pass the return value directly in `plugins: [...]` as README shows.
- `@commandkit/redis`: `RedisCache` from `@commandkit/redis` is DEPRECATED — use `@commandkit/cache/redis` (per its README).
- `@commandkit/legacy`: DEPRECATED per README — migrate to modern patterns, do not adopt for new bots.
- `@commandkit/ratelimit`: version is 0.0.0 in repo (unreleased) while others are 1.2.1 — pin explicitly.
- npm `commandkit` is 1.2.6 while repo manifests say 1.2.1 (checked 2026-11-06) — prefer npm version for installs.
