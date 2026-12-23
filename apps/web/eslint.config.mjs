import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    files: ['src/**/*.{ts,tsx}', 'e2e/**/*.ts'],
    extends: [tseslint.configs.recommended],
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      'no-restricted-imports': [
        'error',
        {
          // The web app may not reach into the engine's internals —
          // only its public entry module.
          patterns: [
            {
              group: ['@credora/engine/*'],
              message: 'Import from "@credora/engine" (the public entry) only.',
            },
          ],
        },
      ],
    },
  },
  {
    ignores: ['dist/**', 'node_modules/**', '.next/**', '*.config.*'],
  },
);
