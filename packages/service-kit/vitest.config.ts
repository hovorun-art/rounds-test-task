import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';
import { workspaceTest } from '../../tooling/vitest.js';

export default defineConfig({ plugins: [swc.vite({ module: { type: 'es6' } })], test: workspaceTest() });
