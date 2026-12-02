import { globSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { defineConfig } from 'vitest/config';
import { workspaceTest } from './tooling/vitest.js';

/**
 * The root config runs unit tests only (`npx vitest related ...` while writing code): the integration and e2e
 * tests start containers and run through `npm run check:full` and `npm run test:e2e` in each workspace.
 */
export default defineConfig({
  test: {
    maxWorkers: workspaceTest().maxWorkers,
    projects: globSync('{apps,packages,tests,tools}/*/vitest.config.ts').map((config) => ({
      extends: config,
      root: dirname(config),
      test: {
        name: JSON.parse(readFileSync(join(dirname(config), 'package.json'), 'utf8')).name,
        exclude: ['**/*.int.test.ts', '**/*.e2e.test.ts'],
      },
    })),
  },
});
