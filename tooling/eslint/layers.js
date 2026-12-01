import { fileURLToPath } from 'node:url';
import boundaries from 'eslint-plugin-boundaries';

// Onion layers of a backend app (.claude/rules/backend.md): domain <- infra <- app.
// Only *.module.ts files of app/ import infra/ to wire it.
export const backendLayers = {
  files: ['apps/*/src/**/*.ts'],
  plugins: { boundaries },
  settings: {
    'boundaries/root-path': fileURLToPath(new URL('../..', import.meta.url)),
    'import/resolver': { typescript: { project: false } },
    'boundaries/elements': [
      { type: 'domain', pattern: 'apps/*/src/domain' },
      { type: 'infra', pattern: 'apps/*/src/infra' },
      { type: 'app', pattern: 'apps/*/src/app' },
    ],
    'boundaries/files': [{ pattern: '**/*.module.ts', category: 'module' }],
  },
  rules: {
    'boundaries/dependencies': [
      'error',
      {
        default: 'allow',
        policies: [
          { from: { element: { type: 'domain' } }, disallow: { to: { element: { types: ['infra', 'app'] } } } },
          { from: { element: { type: 'infra' } }, disallow: { to: { element: { type: 'app' } } } },
          { from: { element: { type: 'app' } }, disallow: { to: { element: { type: 'infra' } } } },
          { from: { file: { categories: 'module' } }, allow: { to: { element: { type: 'infra' } } } },
        ],
      },
    ],
  },
};

export const domainWithoutFrameworks = {
  files: ['apps/*/src/domain/**/*.ts'],
  ignores: ['**/*.test.ts'],
  rules: {
    'no-restricted-imports': ['error', { patterns: ['@nestjs/*', '@prisma/*', 'pino', 'express', 'pg'] }],
  },
};
