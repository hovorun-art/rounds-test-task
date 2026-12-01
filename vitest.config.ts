import { defineConfig } from 'vitest/config';
import { workspaceTest } from './tooling/vitest.js';

export default defineConfig({
  test: {
    maxWorkers: workspaceTest().maxWorkers,
    projects: ['apps/*/vitest.config.ts', 'packages/*/vitest.config.ts', 'tests/*/vitest.config.ts'],
  },
});
