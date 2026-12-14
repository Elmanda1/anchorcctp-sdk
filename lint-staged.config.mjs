export default {
  'packages/{core,cli}/{src,test}/**/*.ts': 'eslint --max-warnings=0',
  'apps/demo/**/*.{ts,tsx,js,jsx}': () => 'npm run lint --workspace=@anchor-cctp/demo',
};
