import { defineConfig } from 'vitest/config';
import { workspaceTest } from '../../tooling/vitest.js';

// Integration and e2e files each start a PostgreSQL container and migrate it in `beforeAll`.
export default defineConfig({ test: workspaceTest({ hookTimeout: 60_000 }) });
