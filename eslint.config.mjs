import tseslint from 'typescript-eslint';

const typed = ['packages/*/src/**/*.ts', 'packages/*/test/**/*.ts'];

export default tseslint.config(
  { ignores: ['dist/**', 'coverage/**', 'node_modules/**'] },
  ...tseslint.configs.recommended,
  ...[...tseslint.configs.strictTypeChecked, ...tseslint.configs.stylisticTypeChecked].map((c) => ({
    ...c,
    files: typed,
  })),
  {
    files: typed,
    languageOptions: {
      parserOptions: {
        project: ['./packages/core/tsconfig.test.json', './packages/cli/tsconfig.test.json', './packages/relay/tsconfig.test.json'],
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  {
    files: ['packages/*/src/**/*.ts'],
    rules: {
      'no-console': 'error',
      eqeqeq: ['error', 'always'],
      '@typescript-eslint/switch-exhaustiveness-check': 'error',
    },
  },
  {
    // Dependency direction is one-way: cli/demo -> core.
    files: ['packages/core/src/**/*.ts', 'packages/core/test/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: ['@anchor-cctp/cli', '**/cli/**', '**/apps/**'] },
      ],
    },
  },
  {
    // Tests build typed stubs and mocks; `any` there is deliberate. Keep all
    // other rules (unused code, require imports) enforced.
    files: ['packages/*/test/**/*.ts'],
    rules: {
      '@typescript-eslint/no-explicit-any': 'off',
      // Deliberate `any` mocks make the unsafe-* family pure noise in tests.
      '@typescript-eslint/no-unsafe-assignment': 'off',
      '@typescript-eslint/no-unsafe-member-access': 'off',
      '@typescript-eslint/no-unsafe-call': 'off',
      '@typescript-eslint/no-unsafe-argument': 'off',
      '@typescript-eslint/no-unsafe-return': 'off',
      // Async mocks implement async interfaces without awaiting; stubs are often no-ops.
      '@typescript-eslint/require-await': 'off',
      '@typescript-eslint/no-empty-function': 'off',
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', ignoreRestSiblings: true },
      ],
    },
  },
);
