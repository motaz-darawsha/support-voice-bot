# Usage — @commandkit/cache

## Verbatim package README (packages/cache/README.md)

# `@commandkit/cache`

CommandKit plugin for cache management.

## Installation

```bash
npm install @commandkit/cache
```

## Usage

To use the `@commandkit/cache` plugin, you need to add it to your CommandKit application. This can be done by importing the plugin and adding it to your configuration.

```ts
import { cache } from '@commandkit/cache';

export default defineConfig({
  plugins: [cache()],
});
```

Next, you can define advanced configurations for the plugin if needed. For example, you can set a custom cache provider:

```ts
import { setCacheProvider } from '@commandkit/cache';
import { RedisCache } from '@commandkit/cache/providers/redis';

setCacheProvider(new RedisCache({...}));
```

Then, you can add `"use cache"` directive to the function you want to cache. For example:

```ts
import { cacheTag, cacheLife } from '@commandkit/cache';

async function fetchDogs() {
  'use cache';

  cacheTag('dogs');
  cacheLife('1h');

  const dogs = await fetch('https://example.com/dogs');
  return dogs.json();
}
```

Now the `fetchDogs` function will be cached for 1 hour. You can perform on-demand cache invalidation or revalidation using the `invalidate` and `revalidate` methods:

```ts
import { revalidateTag } from '@commandkit/cache';

async function refreshCache() {
  // revalidate the cache for the "dogs" tag. This will fetch fresh data and update the cache.
  await revalidateTag('dogs');
}
```

## Pitfalls / troubleshooting

- `commandkit` subpath imports (e.g. `commandkit/config`, `commandkit/hooks`) resolve via the core package `exports` map — check `packages/commandkit/package.json`.
- Plugin factories return arrays/tuples of compiler+runtime plugins in several packages (ai, cache, i18n, legacy, ratelimit, workflow) — spread is not needed; pass the return value directly in `plugins: [...]` as README shows.
- `@commandkit/redis`: `RedisCache` from `@commandkit/redis` is DEPRECATED — use `@commandkit/cache/redis` (per its README).
- `@commandkit/legacy`: DEPRECATED per README — migrate to modern patterns, do not adopt for new bots.
- `@commandkit/ratelimit`: version is 0.0.0 in repo (unreleased) while others are 1.2.1 — pin explicitly.
- npm `commandkit` is 1.2.6 while repo manifests say 1.2.1 (checked 2026-11-06) — prefer npm version for installs.
