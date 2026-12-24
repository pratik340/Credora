import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    files: ['src/**/*.{ts,tsx}', 'e2e/**/*.ts'],
    extends: [tseslint.configs.recommended],
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      // All server-side output goes through the structured logger
      // (src/lib/logging/logger.ts) — raw console calls bypass redaction.
      'no-console': 'error',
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
    // The console MAIL ADAPTER: mail-sender.ts is a transport whose delivery
    // mechanism IS console output (dev adapter). These lines are email
    // delivery, not logging — routing them through the logger would
    // recursively "log" outgoing mail. Redaction there is enforced by its
    // own tests (mail-sender.test.ts).
    files: ['src/lib/mail/mail-sender.ts'],
    rules: {
      'no-console': 'off',
    },
  },
  {
    // Tests may use console directly (spying, debugging output). E2E
    // scripts (fixture seeder, isolation gate) run standalone outside the
    // app process — console is their only output channel.
    files: [
      'src/**/*.test.ts',
      'src/**/*.test.tsx',
      'src/**/__tests__/**',
      'e2e/**',
    ],
    rules: {
      'no-console': 'off',
    },
  },
  {
    ignores: ['dist/**', 'node_modules/**', '.next/**', '*.config.*'],
  },
);
