// apps/demo has its own lint-staged.config.mjs (lint-staged runs it from that directory).
export default {
  'packages/{core,cli,relay}/{src,test}/**/*.ts': 'eslint --max-warnings=0',
};
