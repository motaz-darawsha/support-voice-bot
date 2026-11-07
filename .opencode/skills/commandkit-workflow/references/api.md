# API — @commandkit/workflow (8 exported symbols)

Extracted by regex over `packages/workflow/src/**/*.ts` (`export class|function|const|interface|type|enum` + `export {...}`). Verify against `packages/workflow/src/index.ts` and `dist/*.d.ts` after build.

- `CommonWorkflowPluginOptions`
- `LocalBuilder`
- `LocalBuilderOptions`
- `WorkflowCompilerPlugin`
- `WorkflowCompilerPluginOptions`
- `WorkflowPlugin`
- `WorkflowPluginOptions`
- `workflow`

Package: name=@commandkit/workflow version=1.2.1 private=None
Exports field: `{'.': {'types': './dist/index.d.ts', 'import': './dist/index.js'}, './handler': {'types': './dist/public-handler.d.ts', 'import': './dist/public-handler.js'}}`
Dependencies: {'@hono/node-server': '^2.1.4', '@workflow/builders': 'catalog:workflow', '@workflow/rollup': 'catalog:workflow', 'hono': '^4.13.13'}
Description: CommandKit plugin for useworkflow.dev
Source files: 6 — src/builder.ts, src/compiler-plugin.ts, src/handler.ts, src/index.ts, src/plugin.ts, src/public-handler.ts
