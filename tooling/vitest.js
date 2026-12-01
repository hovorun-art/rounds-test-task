import { availableParallelism } from 'node:os';

/**
 * Vitest `test` options of a workspace: half the cores, because Turborepo runs several workspaces at once,
 * and a pass when a workspace has no tests yet. The workspace scripts pick the level by file name:
 * `test:unit` excludes `*.int.test.ts` and `*.e2e.test.ts`, the other two pass the suffix as a filter.
 * `options` are more Vitest options (for example `environment`, `isolate` or `setupFiles`).
 * @param {Record<string, unknown>} [options]
 */
export function workspaceTest(options = {}) {
  return {
    maxWorkers: Math.max(1, Math.floor(availableParallelism() / 2)),
    passWithNoTests: true,
    exclude: ['**/node_modules/**', '**/dist/**'],
    ...options,
  };
}
