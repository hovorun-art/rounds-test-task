import { defineConfig } from 'vitest/config';
import { workspaceTest } from '../../tooling/vitest.js';

export default defineConfig({
  test: workspaceTest({ environment: 'jsdom', isolate: false, setupFiles: ['./src/test-setup.ts'] }),
});
