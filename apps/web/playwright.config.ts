import { defineConfig } from '@playwright/test';

// Browser tests live in e2e/; the unit tests next to the components are Vitest's.
export default defineConfig({ testDir: 'e2e' });
