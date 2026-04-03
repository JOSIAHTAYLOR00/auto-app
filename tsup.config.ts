import { defineConfig } from 'tsup';

export default defineConfig([
  // Main library entry
  {
    entry: {
      index: 'src/index.ts',
    },
    format: ['esm'],
    dts: true,
    sourcemap: true,
    clean: true,
    target: 'node18',
    splitting: false,
    treeshake: true,
    minify: false,
  },
  // CLI entry with shebang
  {
    entry: {
      'cli/index': 'src/cli/index.ts',
    },
    format: ['esm'],
    dts: false,
    sourcemap: true,
    clean: false,
    target: 'node18',
    splitting: false,
    treeshake: true,
    minify: false,
    banner: {
      js: '#!/usr/bin/env node',
    },
  },
]);
