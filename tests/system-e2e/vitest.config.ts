import { defineConfig } from 'vitest/config';
import { workspaceTest } from '../../tooling/vitest.js';

export default defineConfig({ test: workspaceTest({ testTimeout: 300_000, hookTimeout: 600_000, fileParallelism: false }) });
