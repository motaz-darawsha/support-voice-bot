# Usage — @commandkit/queue

## Verbatim package README (packages/queue/README.md)

# @commandkit/queue

Service agnostic message queue api for commandkit

## Installation

```bash
npm install @commandkit/queue
```

## Usage

### Driver configuration

#### `@discordjs/brokers`

First you need to install the dependencies:

```bash
npm install @discordjs/brokers ioredis
```

```typescript
import Redis from 'ioredis';
import { PubSubRedisBroker } from '@discordjs/brokers';
import { RedisPubSubDriver } from '@commandkit/queue/discordjs';
import { setDriver } from '@commandkit/queue';

const broker = new PubSubRedisBroker(new Redis());
const driver = new RedisPubSubDriver(broker);

setDriver(driver);
```

### Example of sending and receiving a message

```typescript
import { send, receive } from '@commandkit/queue';

// publisher
await send('topic', { message: 'Hello World!' });

// subscriber
await receive('topic', (m) => {
  console.log(m.message); // "Hello World!"
});
```

## Documentation

https://commandkit.dev/docs/next/api-reference/queue

## Pitfalls / troubleshooting

- `commandkit` subpath imports (e.g. `commandkit/config`, `commandkit/hooks`) resolve via the core package `exports` map — check `packages/commandkit/package.json`.
- Plugin factories return arrays/tuples of compiler+runtime plugins in several packages (ai, cache, i18n, legacy, ratelimit, workflow) — spread is not needed; pass the return value directly in `plugins: [...]` as README shows.
- `@commandkit/redis`: `RedisCache` from `@commandkit/redis` is DEPRECATED — use `@commandkit/cache/redis` (per its README).
- `@commandkit/legacy`: DEPRECATED per README — migrate to modern patterns, do not adopt for new bots.
- `@commandkit/ratelimit`: version is 0.0.0 in repo (unreleased) while others are 1.2.1 — pin explicitly.
- npm `commandkit` is 1.2.6 while repo manifests say 1.2.1 (checked 2026-11-06) — prefer npm version for installs.
