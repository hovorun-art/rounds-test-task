import { defineConfig } from 'vitest/config';
import { workspaceTest } from '../../tooling/vitest.js';

export default defineConfig({
  test: workspaceTest({ globalSetup: ['build-images.global.ts'], testTimeout: 60_000, hookTimeout: 120_000 }),
});
