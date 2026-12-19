import tseslint from 'typescript-eslint';

// Engine import boundary (blueprint): this package is PURE TypeScript.
// It must import nothing from apps/web, no database client, no framework code.
const FORBIDDEN = [
  ['next', '@credora/engine is a pure package — importing "next" is forbidden'],
  ['next/headers', '@credora/engine is a pure package — importing "next/headers" is forbidden'],
  ['next/server', '@credora/engine is a pure package — importing "next/server" is forbidden'],
  ['react', '@credora/engine is a pure package — importing "react" is forbidden'],
  ['react-dom', '@credora/engine is a pure package — importing "react-dom" is forbidden'],
  ['@prisma/client', '@credora/engine is a pure package — importing the DB client is forbidden'],
  ['@credora/web', '@credora/engine must not import the web app'],
];
const FORBIDDEN_PATTERNS = [
  ['apps/web/**', '@credora/engine must not import the web app'],
  ['next/*', '@credora/engine is a pure package — importing "next/*" is forbidden'],
  ['react/*', '@credora/engine is a pure package — importing "react/*" is forbidden'],
  ['@prisma/*', '@credora/engine is a pure package — importing "@prisma/*" is forbidden'],
].map(([pattern, message]) => ({ group: [pattern], message }));

export default tseslint.config(
  {
    files: ['src/**/*.ts'],
    extends: [tseslint.configs.recommended],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: FORBIDDEN.map(([name, message]) => ({ name, message })),
          patterns: FORBIDDEN_PATTERNS,
        },
      ],
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/explicit-function-return-type': ['error', { allowExpressions: true }],
    },
  },
  {
    ignores: ['dist/**', 'node_modules/**', '*.config.*'],
  },
);
