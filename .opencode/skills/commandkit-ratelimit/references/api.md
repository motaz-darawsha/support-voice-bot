# API — @commandkit/ratelimit (79 exported symbols)

Extracted by regex over `packages/ratelimit/src/**/*.ts` (`export class|function|const|interface|type|enum` + `export {...}`). Verify against `packages/ratelimit/src/index.ts` and `dist/*.d.ts` after build.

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
- `RateLimitExemptionScope`
- `RateLimitHookContext`
- `RateLimitHooks`
- `RateLimitKeyResolver`
- `RateLimitLimiterConfig`
- `RateLimitPlugin`
- `RateLimitPluginOptions`
- `RateLimitQueueOptions`
- `RateLimitResponseHandler`
- `RateLimitResult`
- `RateLimitRoleLimitStrategy`
- `RateLimitRuntimeContext`
- `RateLimitScope`
- `RateLimitStorage`
- `RateLimitStorageConfig`
- `RateLimitStoreValue`
- `RateLimitWindowConfig`
- `RedisRateLimitStorage`
- `ResetAllRateLimitsParams`
- `ResetRateLimitParams`
- `ResolveScopeKeyParams`
- `ResolvedLimiterConfig`
- `ResolvedScopeKey`
- `SlidingWindowConsumeResult`
- `SlidingWindowLogAlgorithm`
- `TokenBucketAlgorithm`
- `TokenBucketConfig`
- `UseRateLimitDirectivePlugin`
- `ViolationOptions`
- `ViolationTracker`
- `buildExemptionKey`
- `buildExemptionPrefix`
- `buildScopePrefix`
- `clampAtLeast`
- `configureRatelimit`
- `getDriver`
- `getRateLimitConfig`
- `getRateLimitInfo`
- `getRateLimitRuntime`
- `getRateLimitStorage`
- `getRoleIds`
- `isRateLimitConfigured`
- `mergeLimiterConfigs`
- `parseExemptionKey`
- `ratelimit`
- `resolveDuration`
- `resolveExemptionKeys`
- `resolveLimiterConfig`
- `resolveLimiterConfigs`
- `resolveScopeKey`
- `resolveScopeKeys`
- `setDriver`
- `setRateLimitRuntime`
- `setRateLimitStorage`

Package: name=@commandkit/ratelimit version=0.0.0 private=None
Exports field: `{'.': {'import': './dist/index.js', 'types': './dist/index.d.ts'}, './redis': {'import': './dist/providers/redis.js', 'types': './dist/providers/redis.d.ts'}, './memory': {'import': './dist/providers/memory.js', 'types': './dist/providers/memory.d.ts'}, './fallback': {'import': './dist/providers/fallback.js', 'types': './dist/providers/fallback.d.ts'}}`
Dependencies: {'ioredis': '^5.11.1', 'ms': '^2.1.3'}
Description: CommandKit plugin that provides advanced rate limiting
Source files: 27 — src/api.ts, src/augmentation.ts, src/configure.ts, src/constants.ts, src/directive/use-ratelimit-directive.ts, src/directive/use-ratelimit.ts, src/engine/RateLimitEngine.ts, src/engine/algorithms/fixed-window.ts, src/engine/algorithms/leaky-bucket.ts, src/engine/algorithms/sliding-window.ts, src/engine/algorithms/token-bucket.ts, src/engine/violations.ts, src/errors.ts, src/index.ts, src/plugin.ts, src/providers/fallback.ts, src/providers/memory.ts, src/providers/redis.ts, src/runtime.ts, src/storage/fallback.ts, src/storage/memory.ts, src/storage/redis.ts, src/types.ts, src/utils/config.ts, src/utils/keys.ts, src/utils/locking.ts, src/utils/time.ts
