// Runs with apps/demo as cwd, so ESLint picks up the demo's own config.
export default {
  // A change to the lint or TS setup can affect any file: lint the whole app.
  '{eslint.config.js,tsconfig*.json}': () => 'eslint .',
  // A plain string: lint-staged appends the staged paths as separate arguments.
  '*.{ts,tsx,js,jsx}': 'eslint',
};
