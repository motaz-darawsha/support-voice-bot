# Usage — @commandkit/workflow

## Verbatim package README (packages/workflow/README.md)

# @commandkit/workflow

CommandKit plugin for [useworkflow.dev](https://useworkflow.dev).

## Installation

```bash
npm install @commandkit/workflow workflow
```

## Usage

```typescript
import { defineConfig } from 'commandkit/config';
import { workflow } from '@commandkit/workflow';

export default defineConfig({
  plugins: [workflow()],
});
```

Then, add workflow functions inside `src/workflows` directory.

```typescript
import { sleep } from 'workflow';
import { useClient } from 'commandkit/hooks';

export async function greetUserWorkflow(userId: string) {
  'use workflow';

  await greetUser(userId);

  await sleep('5 seconds');

  await greetUser(userId, true);

  return { success: true };
}

async function greetUser(userId: string, again = false) {
  'use step';

  const client = useClient<true>();

  const user = await client.users.fetch(userId);

  const message = again ? 'Hello again!' : 'Hello!';

  await user.send(message);
}
```

Now, you can run the workflow using the `start` function in your commands (or other places).

```typescript
import { start } from 'workflow/api';
import { greetUserWorkflow } from '@/workflows/greet';

export const command: CommandData = {
  name: 'greet',
  description: 'Greet command',
};

export const chatInput: ChatInputCommand = async (ctx) => {
  await ctx.interaction.reply("I'm gonna greet you :wink:");
  await start(greetUserWorkflow, [ctx.interaction.user.id]);
};
```

## Using custom Worlds

You can use any world providers from [useworkflow.dev/worlds](https://useworkflow.dev/worlds) or create your own custom world. Refer to the [Building a World](https://useworkflow.dev/docs/deploying/building-a-world) documentation for more details.

## Documentation

https://commandkit.dev/docs/next/api-reference/workflow

## Pitfalls / troubleshooting

- `commandkit` subpath imports (e.g. `commandkit/config`, `commandkit/hooks`) resolve via the core package `exports` map — check `packages/commandkit/package.json`.
- Plugin factories return arrays/tuples of compiler+runtime plugins in several packages (ai, cache, i18n, legacy, ratelimit, workflow) — spread is not needed; pass the return value directly in `plugins: [...]` as README shows.
- `@commandkit/redis`: `RedisCache` from `@commandkit/redis` is DEPRECATED — use `@commandkit/cache/redis` (per its README).
- `@commandkit/legacy`: DEPRECATED per README — migrate to modern patterns, do not adopt for new bots.
- `@commandkit/ratelimit`: version is 0.0.0 in repo (unreleased) while others are 1.2.1 — pin explicitly.
- npm `commandkit` is 1.2.6 while repo manifests say 1.2.1 (checked 2026-11-06) — prefer npm version for installs.
