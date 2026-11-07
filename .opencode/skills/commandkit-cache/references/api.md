# API — @commandkit/cache (19 exported symbols)

Extracted by regex over `packages/cache/src/**/*.ts` (`export class|function|const|interface|type|enum` + `export {...}`). Verify against `packages/cache/src/index.ts` and `dist/*.d.ts` after build.

- `$ckitiucw`
- `Awaitable`
- `CacheContext`
- `CacheEntry`
- `CacheMetadata`
- `CachePlugin`
- `CacheProvider`
- `DeserializeFunction`
- `MemoryCache`
- `RedisCache`
- `SerializeFunction`
- `UseCacheDirectivePlugin`
- `cache`
- `cacheLife`
- `cacheTag`
- `createHash`
- `getCacheProvider`
- `isCachedFunction`
- `setCacheProvider`

Package: name=@commandkit/cache version=1.2.1 private=None
Exports field: `{'.': {'import': './dist/index.js', 'types': './dist/index.d.ts'}, './redis': {'import': './dist/providers/redis.js', 'types': './dist/providers/redis.d.ts'}, './memory-cache': {'import': './dist/providers/memory-cache.js', 'types': './dist/providers/memory-cache.d.ts'}}`
Dependencies: {'ms': '^2.1.3', 'stable-hash': '^0.0.6'}
Description: CommandKit plugin that provides caching apis
Source files: 8 — src/cache-plugin.ts, src/cache-provider.ts, src/index.ts, src/providers/memory-cache.ts, src/providers/redis.ts, src/use-cache-directive.ts, src/use-cache.ts, src/utils.ts
