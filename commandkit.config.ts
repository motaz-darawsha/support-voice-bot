import { defineConfig } from 'commandkit/config';

export default defineConfig({
  // Production builds are type-checked separately with `npm run typecheck`;
  // `npm run build` runs the bundler plus the full verification chain.
  static: true,
  sourceMap: { development: true, production: false },
});
