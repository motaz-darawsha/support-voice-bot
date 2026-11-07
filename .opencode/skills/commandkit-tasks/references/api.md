# API — @commandkit/tasks (21 exported symbols)

Extracted by regex over `packages/tasks/src/**/*.ts` (`export class|function|const|interface|type|enum` + `export {...}`). Verify against `packages/tasks/src/index.ts` and `dist/*.d.ts` after build.

- `BullMQDriver`
- `PartialTaskData`
- `SQLiteDriver`
- `Task`
- `TaskContext`
- `TaskContextData`
- `TaskData`
- `TaskDefinition`
- `TaskDriver`
- `TaskDriverManager`
- `TaskExecutionData`
- `TaskRunner`
- `TaskSchedule`
- `TasksPlugin`
- `TasksPluginOptions`
- `createTask`
- `deleteTask`
- `setDriver`
- `task`
- `taskDriverManager`
- `tasks`

Package: name=@commandkit/tasks version=1.2.1 private=None
Exports field: `{'.': {'types': './dist/index.d.ts', 'import': './dist/index.js', 'require': './dist/index.js'}, './bullmq': {'types': './dist/drivers/bullmq.d.ts', 'import': './dist/drivers/bullmq.js', 'require': './dist/drivers/bullmq.js'}, './sqlite': {'types': './dist/drivers/sqlite.d.ts', 'import': './dist/drivers/sqlite.js', 'require': './dist/drivers/sqlite.js'}}`
Dependencies: {'cron-parser': '^5.10.2'}
Description: Task management plugin for CommandKit
Source files: 9 — src/context.ts, src/driver-manager.ts, src/driver.ts, src/drivers/bullmq.ts, src/drivers/sqlite.ts, src/index.ts, src/plugin.ts, src/task.ts, src/types.ts
