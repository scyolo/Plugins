import { defineConfig } from 'tsdown';

export default defineConfig([
  {
    entry: { index: 'src/host/index.ts' },
    format: 'esm',
    platform: 'node',
    target: 'es2022',
    outDir: 'lib',
    clean: false,
    skipNodeModulesBundle: true,
    logLevel: 'silent',
  },
  {
    entry: { client: 'src/client/index.ts' },
    format: 'iife',
    platform: 'browser',
    target: 'es2022',
    outDir: 'lib',
    clean: false,
    skipNodeModulesBundle: true,
    logLevel: 'silent',
  },
]);
