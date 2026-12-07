const env =
  (import.meta as unknown as { env?: Record<string, string | boolean | undefined> }).env ?? {};

/**
 * Docs live at /docs/ in production (merged by build:site). In dev, the demo
 * server has no /docs route, so point at the VitePress dev server instead.
 */
export const DOCS_URL: string =
  typeof env.VITE_DOCS_URL === 'string' && env.VITE_DOCS_URL
    ? env.VITE_DOCS_URL
    : env.DEV
      ? 'http://localhost:5174/docs/'
      : '/docs/';
