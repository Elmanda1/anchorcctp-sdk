import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

function seoMetaPlugin() {
  return {
    name: 'anchorcctp-seo-meta',
    transformIndexHtml(html) {
      const tags = [];
      const isPreview =
        process.env.VERCEL_ENV !== undefined && process.env.VERCEL_ENV !== 'production';

      if (isPreview) {
        tags.push({
          tag: 'meta',
          attrs: { name: 'robots', content: 'noindex, nofollow' },
          injectTo: 'head',
        });
      }
      if (process.env.VITE_GSC_VERIFICATION) {
        tags.push({
          tag: 'meta',
          attrs: {
            name: 'google-site-verification',
            content: process.env.VITE_GSC_VERIFICATION,
          },
          injectTo: 'head',
        });
      }
      if (process.env.VITE_BING_VERIFICATION) {
        tags.push({
          tag: 'meta',
          attrs: {
            name: 'msvalidate.01',
            content: process.env.VITE_BING_VERIFICATION,
          },
          injectTo: 'head',
        });
      }

      return { html, tags };
    },
  };
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), seoMetaPlugin()],
  resolve: {
    alias: {
      '@anchor-cctp/core-sdk': path.resolve(__dirname, '../../packages/core/dist/esm/index.js'),
    },
  },
  server: {
    proxy: {
      '/api': {
        target: 'http://localhost:3001',
        changeOrigin: true,
      },
    },
  },
})

