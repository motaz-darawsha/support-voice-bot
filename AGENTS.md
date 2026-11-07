# AGENTS.md — working on this project

Instructions for any AI coding agent (or human) contributing to this repository.

## Non-negotiable rules

1. **Use the project skills.** Before touching framework code, load the relevant
   skill from `.opencode/skills/` (e.g. `commandkit`, `commandkit-ai`). Skills are
   the source of truth for API shape and directory conventions.
2. **Verify against the installed package, not memory.** The installed
   `commandkit` version can be newer than the bundled skill references. Read
   `node_modules/commandkit/dist/*.d.ts` and the compiled
   `node_modules/commandkit/dist/**.js` before using any API. Never invent an
   export.
3. **No suppressions.** `eslint-disable*`, `@ts-ignore`, `@ts-expect-error` and
   `any` escape hatches are not allowed. Fix the root cause. The only permitted
   casts are the documented cross-declaration bridges:
   - `src/app/commands/_kit/handler.ts` — `as unknown as ChatInputCommandInteraction`
     and `as unknown as ChatInputCommandInteraction<'cached'>`.
   - `src/app/events/clientReady/ready.ts` — `Client<true> as unknown as AppServices['client']`.
   - `src/app/events/voiceStateUpdate/voice-state.ts` — `VoiceState as VoiceStateLike` (×2).

   All of them exist because CommandKit's `EventHandler`/`ChatInputCommand`
   typings are built from the CommonJS copy of the discord.js declarations while
   this project is ESM; the two copies are separate nominal types (private
   members such as `_roles`, `actions`) over the same runtime objects. Each one
   is placed at the single seam where the two copies meet, never deeper.

4. **No TODOs or dead code.** If something is unused, delete it. If a file is not
   referenced, remove it.
5. **All user-facing text is English.** Logs are structured JSON via `pino`.

## Architecture

```
src/
  app.ts                     CommandKit entry point (bots entry)
  app/
    app.ts                   Dependency graph / service bootstrap
    client.ts                discord.js Client (intents, partials)
    services-registry.ts     Process-wide service registry (globalThis symbol)
    voice-state-router.ts    VOICE_STATE_UPDATE routing
    commands/                CommandKit command tree (see below)
    events/                  CommandKit event handlers
    notification-settings/   Shared /notify mutation helpers
  config/env.ts              Zod-validated environment
  constants/index.ts         Tunables and policy constants
  core/                      Per-guild runtime (queue, voice, notifications, recovery)
  services/                  Process-wide integrations (DB, storage, media, setup)
  types/                     Shared domain types
  utils/                     Errors, logger, Components V2 UI helpers
```

### CommandKit conventions (v1.2.6)

- `src/app/commands/` is scanned by `CommandsRouter`. **Every `.ts` file inside it
  is a command** unless it starts with `_`. Non-command modules therefore live
  outside the tree (`src/app/commands/_kit/`, `src/app/notification-settings/`),
  or inside a `_`-prefixed directory.
- Flat command: `src/app/commands/<name>.ts` exporting `command`, `metadata`,
  `chatInput`.
- Hierarchical command: `src/app/commands/[<name>]/command.ts` (name,
  description, **all subcommand options**, `metadata`, no `chatInput`) plus one
  `<leaf>.subcommand.ts` per leaf (options come from the root; the leaf exports
  `command` + `metadata` + `chatInput`).
- **Every** hierarchical node file — root and leaf — must export `command`.
  `AppCommandHandler.processCommandFile` imports each node with a
  `definitionPath` and throws `no command definition found` without it, so a
  leaf that exports only `{ metadata, chatInput }` (or a destructured subset that
  drops `command`) fails to load at runtime. For a leaf the loader overrides
  `name` with the filesystem token, so the leaf `command` is a minimal
  `{ name: '<leaf token>' }`; the registered payload still comes from the root.
  Always re-export with `export const { command, metadata, chatInput } = module;`.
- Leaf directories may hold extra files, but each one must start with `_` to be
  ignored, and a stray `.ts` file is reported as `UNSUPPORTED_FILE_IN_COMMAND_DIRECTORY`.
- Middleware: `+global-middleware.ts`, `+middleware.ts` (same directory only),
  `+<name>.middleware.ts`. Ancestor middleware does **not** inherit into
  hierarchical leaves.
- `NON_LEAF_NODE_MAY_HAVE_HANDLERS` is emitted by the router for **every** root
  with children regardless of exports; the loader only warns if a root actually
  exports `chatInput`/`message`/`autocomplete`. Keep roots handler-free.

### Permissions

Two independent layers — never remove either:

1. **CommandKit native metadata** — `configMetadata()` / `publicMetadata()` in
   `_kit/command-kit.ts`, exported as `metadata` from each command module.
   CommandKit's built-in middleware replies ephemerally and calls
   `stopMiddlewares()` before the handler runs. Hierarchical roots declare it
   (children take the parent's payload) and every leaf declares it too.
2. **Server-side re-check** inside `guardedRun` in `_kit/command-kit.ts`: the
   permission is read from the live interaction immediately before any side
   effect, so it survives `disablePermissionsMiddleware`.

`setDefaultMemberPermissions` is a UI hint only and is never a security boundary.

### Cooldown semantics (do not regress)

The audio cooldown is **per server**, set with `/config cooldown scope seconds`.
`src/core/cooldown.ts` documents the invariants; in short:

- The window opens in `GamesManager.playCurrentBatch` — when audio starts — and
  nowhere else. Never on arrival: that is what causes voice joins for members
  who must not hear the audio yet.
- It is never extended or re-anchored; `check()` never writes.
- A guild with `cooldownScope === null` does not play at all — no silent defaults.
- Scenario tests for these rules live in `tests/unit/cooldown.test.ts` and
  `tests/unit/games-manager.test.ts`.

### Command subcommand options

Every `*.subcommand.ts` leaf declares **its own** description and options via
`defineConfigSubcommand(name, description, configure, run)`. CommandKit builds
the subcommand payload from the leaf's `command` (`buildHierarchicalOption`) and
never reads the parent's options; an option declared in the root silently
disappears from Discord and the subcommand is registered as "No command
description set." with no parameters. Verify what Discord actually stored, not
what the source says:

```bash
curl -s -H "Authorization: Bot $DISCORD_TOKEN" \
  "https://discord.com/api/v10/applications/$APP_ID/commands"
```

Every leaf re-exports `{ command, metadata, chatInput }`.

## Verification

Run the full chain before proposing a change is complete:

```bash
npm run verify     # typecheck → lint → format:check → test → build
npm run audit      # npm audit --audit-level=high
```

To confirm the command tree is discovered correctly, run the router directly:

```bash
node -e "import('./node_modules/commandkit/dist/app/router/CommandsRouter.js').then(async m => {
  const r = new m.CommandsRouter({ entrypoint: process.cwd() + '/src/app/commands' });
  const d = await r.scan();
  console.log(Object.values(d.treeNodes).filter(n => n.kind !== 'root').map(n => n.route.join(' > ')));
})"
```
