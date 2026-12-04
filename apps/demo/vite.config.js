import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import path from 'path'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

const STATIC_GEO_SHELL = `
<div class="relative min-h-screen flex flex-col bg-[#070C18] text-slate-100 bg-grid-lines font-sans">
  <div class="pt-32 lg:pt-40 pb-16">
    <section class="relative pt-8 pb-16 overflow-hidden border-b border-slate-800/80 w-full">
      <div class="w-full max-w-[1700px] mx-auto px-6 sm:px-10 lg:px-16">
        <div class="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
          <div class="lg:col-span-7 space-y-6 text-left">
            <h1 class="text-4xl sm:text-6xl lg:text-7xl font-black text-white tracking-tight leading-[1.08]">
              Cross-Chain USDC <br />
              <span class="text-transparent bg-clip-text bg-gradient-to-r from-[#3E6BFF] via-[#60A5FA] to-[#06B6D4]">Settlement</span> <br />
              for Stellar Anchors.
            </h1>
            <p class="text-slate-300 text-base sm:text-lg max-w-2xl leading-relaxed font-medium">
              AnchorCCTP settles 1:1 USDC deposits from <strong class="text-white">26+ Circle CCTP domains</strong> directly on Stellar. Verified via Circle Iris attestation, executed on Soroban, with automatic 6-to-7 decimal Stroop conversion.
            </p>
            <div class="flex flex-col sm:flex-row items-stretch sm:items-center gap-4 pt-2">
              <a href="#catalog" class="px-7 py-4 rounded-full font-extrabold text-sm bg-[#2553E8] text-white shadow-lg flex items-center justify-center">View catalog &amp; demo</a>
              <a href="/docs/" class="px-7 py-4 rounded-full font-extrabold text-sm bg-slate-900/80 text-white border border-slate-700/60 flex items-center justify-center">SDK Documentation</a>
            </div>
          </div>
          <div class="lg:col-span-5 flex justify-center items-center relative overflow-visible">
            <div class="relative shrink-0 w-[420px] h-[420px] sm:w-[540px] sm:h-[540px] lg:w-[650px] lg:h-[650px] rounded-full">
              <img src="/assets/img/final.svg" alt="AnchorCCTP emblem" width="650" height="650" fetchpriority="high" class="relative z-10 w-full h-full object-contain" />
            </div>
          </div>
        </div>
      </div>
    </section>
    <section id="features" class="py-16 bg-[#070C18] w-full">
      <div class="w-full max-w-[1700px] mx-auto px-6 sm:px-10 lg:px-16 space-y-6">
        <h2 class="text-3xl font-black text-white">CCTP Ingestion Lifecycle &amp; Cross-Chain Core Engine</h2>
        <p class="text-slate-300 max-w-2xl">From source transaction burn to final USDC settlement on Soroban Stellar.</p>
        <ol class="grid grid-cols-1 md:grid-cols-4 gap-6 text-slate-300 text-sm">
          <li><strong>01. Select &amp; Burn:</strong> Call depositForBurn on source chain with destination domain set to Stellar (Domain 27).</li>
          <li><strong>02. Iris Attestation:</strong> Poll Circle Iris API for cryptographic signature proof.</li>
          <li><strong>03. Soroban Forwarder:</strong> Submit proof to Soroban forwarder. 6-to-7 Stroop conversion runs automatically.</li>
          <li><strong>04. Stellar Settlement:</strong> Native Stellar USDC arrives directly into recipient wallet balance.</li>
        </ol>
      </div>
    </section>
    <section id="faq" class="py-24 bg-[#03060c] w-full border-t border-slate-800/60">
      <div class="w-full max-w-[1500px] mx-auto px-4 sm:px-6 lg:px-16 space-y-6">
        <h2 class="text-5xl font-black text-white">Got questions?</h2>
        <dl class="space-y-4 text-slate-300">
          <div><dt class="font-bold text-white">What is AnchorCCTP?</dt><dd>AnchorCCTP is an open-source TypeScript SDK that accepts 1:1 cross-chain USDC deposits from 26+ Circle CCTP blockchains into Stellar without bridging friction.</dd></div>
          <div><dt class="font-bold text-white">How does 6-to-7 Stroop decimal conversion work?</dt><dd>Circle CCTP standardizes on 6 decimal places for USDC, whereas Stellar native assets use 7 decimals (Stroop). AnchorCCTP performs automated integer scaling with zero rounding loss.</dd></div>
          <div><dt class="font-bold text-white">Which Circle CCTP domains are supported?</dt><dd>AnchorCCTP supports all production Circle CCTP domains, including Ethereum, Solana, Arbitrum, Optimism, Polygon, Base, Avalanche, and Stellar (Domain 27).</dd></div>
          <div><dt class="font-bold text-white">What does the Soroban forwarder contract do?</dt><dd>The Soroban contract acts as an on-chain minting proxy on Stellar: it verifies Circle Iris attestation signatures and automatically provisions destination USDC trustlines (capped at 2 XLM).</dd></div>
          <div><dt class="font-bold text-white">How are deposit orders tracked and deduplicated?</dt><dd>Every transfer includes a verified burn hash tracked in an idempotency store. You can query status and inspect attestation proofs on-chain in real time.</dd></div>
        </dl>
      </div>
    </section>
  </div>
</div>
`.trim();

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

      const withShell = html.replace('<div id="root"></div>', `<div id="root">${STATIC_GEO_SHELL}</div>`);
      return { html: withShell, tags };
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
  build: {
    target: 'es2020',
    sourcemap: 'hidden',
    rolldownOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/react-dom') || id.includes('node_modules/react/')) {
            return 'vendor-react';
          }
          if (id.includes('node_modules/framer-motion') || id.includes('node_modules/gsap')) {
            return 'vendor-motion';
          }
          if (id.includes('node_modules/@stellar') || id.includes('packages/core')) {
            return 'vendor-stellar';
          }
          return undefined;
        },
      },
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
