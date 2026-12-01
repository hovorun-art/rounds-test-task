// Class rules of the backend (.claude/rules/backend.md): all logic lives in class methods, and a
// constructor takes at most two objects (deps and params).
export const backendClasses = {
  files: ['apps/*/src/**/*.ts', 'packages/{kernel,service-kit}/src/**/*.ts'],
  ignores: ['apps/web/**', '**/main.ts', '**/*.test.ts', '**/*.controller.ts', '**/*.filter.ts', '**/*.config.ts'],
  rules: {
    'no-restricted-syntax': [
      'error',
      {
        selector: 'Program > FunctionDeclaration, Program > ExportNamedDeclaration > FunctionDeclaration',
        message: 'No free functions: put the logic in a class method.',
      },
      {
        selector: 'Program > VariableDeclaration > VariableDeclarator[init.type="ArrowFunctionExpression"], Program > ExportNamedDeclaration > VariableDeclaration > VariableDeclarator[init.type="ArrowFunctionExpression"]',
        message: 'No free functions: put the logic in a class method.',
      },
      {
        selector: 'MethodDefinition[kind="constructor"] > FunctionExpression[params.length>2]',
        message: 'A constructor takes at most two objects: d (dependencies) and p (params).',
      },
    ],
  },
};
