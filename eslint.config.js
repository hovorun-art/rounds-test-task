import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';
import { backendClasses } from './tooling/eslint/classes.js';
import { backendLayers, domainWithoutFrameworks } from './tooling/eslint/layers.js';

export default tseslint.config(
  { ignores: ['**/dist/**', '**/coverage/**', '**/generated/**', '**/.turbo/**', 'apps/listing-source/**', 'apps/mock-llm/**'] },
  js.configs.recommended,
  tseslint.configs.recommended,
  { languageOptions: { globals: globals.node } },
  backendLayers,
  domainWithoutFrameworks,
  backendClasses,
  {
    files: ['apps/web/**/*.{ts,tsx}'],
    extends: [reactHooks.configs.flat.recommended],
    languageOptions: { globals: globals.browser },
  },
);
