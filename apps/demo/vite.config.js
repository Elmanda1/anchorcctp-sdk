import { defineConfig } from 'vite'
import preact from '@preact/preset-vite'
import path from 'path'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

// Static semantic shell for crawlers that do not execute JavaScript. React
// replaces it on mount; the copy mirrors the rendered page and its JSON-LD.
const STATIC_GEO_SHELL = `
<div class="relative min-h-screen flex flex-col bg-[#070C18] text-slate-100 font-sans">
  <header class="w-full px-6 sm:px-10 lg:px-16 pt-8">
    <nav aria-label="Primary" class="mx-auto flex w-full max-w-[1500px] items-center justify-between gap-6">
      <a href="#hero" class="flex items-center gap-3 font-black tracking-tight text-white">
        <img src="/assets/img/final.svg" alt="AnchorCCTP emblem" width="24" height="32" class="h-8 w-auto" />
        <span>AnchorCCTP</span>
      </a>
      <div class="hidden items-center gap-5 text-sm font-semibold text-slate-300 md:flex">
        <a href="#catalog" class="hover:text-white">How to use</a>
        <a href="#features" class="hover:text-white">How it works</a>
        <a href="#install" class="hover:text-white">Install</a>
        <a href="#faq" class="hover:text-white">FAQ</a>
        <a href="/docs/" class="hover:text-white">Docs</a>
      </div>
    </nav>
  </header>
  <main class="w-full flex-grow pt-24 lg:pt-32 pb-16">
    <section id="hero" class="w-full px-6 sm:px-10 lg:px-16 pb-16">
      <div class="mx-auto grid w-full max-w-[1500px] gap-10 lg:grid-cols-12">
        <div class="lg:col-span-7">
          <h1 class="text-4xl sm:text-5xl lg:text-7xl font-black tracking-tight leading-[0.95] text-white">
            Cross-chain USDC settlement for Stellar anchors.
          </h1>
        </div>
        <div class="lg:col-span-4 lg:col-start-9 border-t border-white/10 pt-6 lg:border-l lg:border-t-0 lg:pl-8 lg:pt-0">
          <p class="font-mono text-xs font-bold uppercase tracking-[0.24em] text-[#6B93FF]">Circle CCTP &middot; Stellar</p>
          <p class="mt-4 text-base sm:text-lg font-medium leading-relaxed text-slate-300">
            AnchorCCTP is an open-source TypeScript SDK and CLI that settles 1:1 USDC deposits from
            <strong class="text-white">26+ Circle CCTP domains</strong> directly on Stellar. It verifies
            Circle Iris attestations, mints through a Soroban forwarder, and converts 6-decimal USDC to
            7-decimal Stroops with exact integer math.
          </p>
          <div class="mt-6 flex flex-col gap-3 sm:flex-row">
            <a href="#catalog" class="rounded-full bg-[#2553E8] px-7 py-4 text-sm font-extrabold text-white text-center">View catalog &amp; demo</a>
            <a href="/docs/" class="rounded-full border border-slate-700/60 bg-slate-900/80 px-7 py-4 text-sm font-extrabold text-white text-center">SDK Documentation</a>
          </div>
        </div>
      </div>
    </section>
    <section id="catalog" class="w-full px-6 sm:px-10 lg:px-16 py-16">
      <div class="mx-auto max-w-[1500px] space-y-4">
        <h2 class="text-3xl font-black text-white tracking-tight sm:text-4xl">How to use AnchorCCTP</h2>
        <p class="max-w-2xl text-slate-300 text-sm font-medium leading-relaxed">
          Connect a Freighter wallet, pick a source Circle CCTP domain, enter a USDC amount, and the
          demo quotes the burn, tracks Circle Iris attestation, and shows the Stellar USDC settle.
          The catalog lists every supported domain with its chain and domain id. The same flow ships
          in the SDK as <code class="font-mono text-slate-200">receive()</code> for anchors that want
          to credit deposits from their own backend.
        </p>
      </div>
    </section>
    <section id="features" class="w-full px-6 sm:px-10 lg:px-16 py-16">
      <div class="mx-auto max-w-[1500px] space-y-8">
        <div class="space-y-2">
          <h2 class="text-3xl font-black text-white tracking-tight sm:text-4xl">CCTP ingestion lifecycle</h2>
          <p class="text-slate-300 max-w-xl text-sm font-medium">
            From source transaction burn to final USDC settlement on Soroban Stellar.
          </p>
        </div>
        <ol class="grid grid-cols-1 md:grid-cols-4 gap-6 text-slate-300 text-sm">
          <li><strong class="text-white">01. Select &amp; Burn:</strong> Call depositForBurn on the source chain with destination domain set to Stellar (Domain 27).</li>
          <li><strong class="text-white">02. Iris Attestation:</strong> Poll the Circle Iris API for cryptographic signature proof.</li>
          <li><strong class="text-white">03. Soroban Forwarder:</strong> Submit the proof to the Soroban forwarder. 6-to-7 Stroop conversion runs automatically.</li>
          <li><strong class="text-white">04. Stellar Settlement:</strong> Native Stellar USDC arrives directly into the recipient wallet balance.</li>
        </ol>
        <h3 class="pt-4 text-2xl font-black text-white tracking-tight">Cross-Chain Core Engine</h3>
        <ul class="grid grid-cols-1 md:grid-cols-2 gap-6 text-sm text-slate-300">
          <li><strong class="text-white">26+ Circle CCTP Domains.</strong> Full support for Ethereum, Arbitrum, Optimism, Solana, Polygon, Base, Avalanche, and all active CCTP chains. <code class="font-mono text-slate-400">npx @anchor-cctp/cli verify --burn-tx 0x9a4f...c812 --domain 6</code></li>
          <li><strong class="text-white">Cryptographic Proof Verification.</strong> Circle Iris API integration with exponential backoff and ECDSA signature checks prior to contract execution.</li>
          <li><strong class="text-white">Lossless Decimal Scaling (6 to 7 Stroops).</strong> Integer math preserves exact value between 6-decimal EVM/SVM tokens and 7-decimal Stellar Stroops.</li>
          <li><strong class="text-white">Soroban Forwarder Contract.</strong> Delegated minting contract with automated trustline creation and a strict 2 XLM reserve ceiling.</li>
          <li><strong class="text-white">Replay Guard &amp; Idempotency.</strong> Prevents double-crediting by tracking processed burn hashes in an append-only transaction store.</li>
          <li><strong class="text-white">SEP-CCTP Ecosystem Standards.</strong> Stellar ecosystem standard extending stellar.toml with verified forwarder addresses and dust collector rules.</li>
        </ul>
      </div>
    </section>
    <section id="install" class="w-full px-6 sm:px-10 lg:px-16 py-16">
      <div class="mx-auto max-w-[1500px] space-y-4">
        <h2 class="text-3xl font-black text-white tracking-tight sm:text-4xl">Install once. Verify everything.</h2>
        <p class="max-w-2xl text-slate-300 text-sm font-medium">
          Install the core SDK and CLI, then run a verification against a burn transaction. The CLI
          checks the Iris attestation, the ECDSA signature, and the replay guard before it reports a
          transfer as ready to mint on Stellar.
        </p>
        <pre class="overflow-x-auto rounded-xl border border-white/10 bg-[#0B132B] p-5 font-mono text-sm text-slate-200"><code>npm i @anchor-cctp/core-sdk @anchor-cctp/cli
npx @anchor-cctp/cli verify --burn-tx 0x9a4f...c812 --domain 6</code></pre>
        <p class="text-slate-400 text-sm">
          Package versions: <code class="font-mono text-slate-200">@anchor-cctp/core-sdk 1.0.1</code>
          and <code class="font-mono text-slate-200">@anchor-cctp/cli 1.0.2</code>.
          Full setup lives in the <a href="/docs/install/packages" class="text-[#8FB0FF] underline">installation guide</a>.
        </p>
      </div>
    </section>
    <section id="faq" class="w-full px-6 sm:px-10 lg:px-16 py-16">
      <div class="mx-auto max-w-[1500px] space-y-6">
        <h2 class="text-3xl font-black text-white tracking-tight sm:text-4xl">Got questions?</h2>
        <dl class="space-y-4 text-slate-300 text-sm leading-relaxed">
          <div><dt class="font-bold text-white">What is AnchorCCTP?</dt><dd>AnchorCCTP is an open-source TypeScript SDK that accepts 1:1 cross-chain USDC deposits from 26+ Circle CCTP blockchains into Stellar without bridging friction.</dd></div>
          <div><dt class="font-bold text-white">How does 6-to-7 Stroop decimal conversion work?</dt><dd>Circle CCTP standardizes on 6 decimal places for USDC, whereas Stellar native assets use 7 decimals (Stroop). AnchorCCTP performs automated integer scaling with zero rounding loss.</dd></div>
          <div><dt class="font-bold text-white">Which Circle CCTP domains are supported?</dt><dd>AnchorCCTP supports all production Circle CCTP domains, including Ethereum, Solana, Arbitrum, Optimism, Polygon, Base, Avalanche, and Stellar (Domain 27).</dd></div>
          <div><dt class="font-bold text-white">What does the Soroban forwarder contract do?</dt><dd>The Soroban contract acts as an on-chain minting proxy on Stellar: it verifies Circle Iris attestation signatures and automatically provisions destination USDC trustlines (capped at 2 XLM).</dd></div>
          <div><dt class="font-bold text-white">How are deposit orders tracked and deduplicated?</dt><dd>Every transfer includes a verified burn hash tracked in an idempotency store. You can query status and inspect attestation proofs on-chain in real time.</dd></div>
        </dl>
      </div>
    </section>
  </main>
  <footer class="w-full border-t border-white/10 px-6 sm:px-10 lg:px-16 py-10 text-sm text-slate-400">
    <p class="mx-auto max-w-[1500px]">
      AnchorCCTP &mdash; MIT licensed.
      <a href="https://github.com/Elmanda1/anchorcctp-sdk" class="text-slate-200 underline" rel="noopener noreferrer">GitHub</a> &middot;
      <a href="/docs/" class="text-slate-200 underline">Documentation</a> &middot;
      <a href="/llms.txt" class="text-slate-200 underline">llms.txt</a>
    </p>
  </footer>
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

      return { html, tags };
    },
  };
}

function seoStaticShellPlugin() {
  return {
    name: 'anchorcctp-geo-shell',
    apply: 'build',
    transformIndexHtml(html) {
      return html.replace('<div id="root"></div>', `<div id="root">${STATIC_GEO_SHELL}</div>`);
    },
  };
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [preact(), seoMetaPlugin(), seoStaticShellPlugin()],
  resolve: {
    // The preset aliases `react` to `preact/compat`. The docs app hoists an older preact to the
    // root node_modules, so hoisted packages must be pointed at this app's copy.
    dedupe: ['preact'],
    alias: {
      // Subpath entries must come before the barrel alias: these pull only the
      // domain table / integer math, so the landing chunk never drags in the
      // full Stellar SDK.
      '@anchor-cctp/core-sdk/domains': path.resolve(__dirname, '../../packages/core/dist/esm/domains/index.js'),
      '@anchor-cctp/core-sdk/evm': path.resolve(__dirname, '../../packages/core/dist/esm/evm/minter.js'),
      '@anchor-cctp/core-sdk/decimals': path.resolve(__dirname, '../../packages/core/dist/esm/decimals/index.js'),
      '@anchor-cctp/core-sdk': path.resolve(__dirname, '../../packages/core/dist/esm/index.js'),
    },
  },
  build: {
    target: 'es2020',
    sourcemap: 'hidden',
    rolldownOptions: {
      output: {
        advancedChunks: {
          groups: [
            {
              name: 'vendor-preact',
              test: /[\\/]node_modules[\\/]preact[\\/]/,
            },
            {
              name: 'vendor-motion',
              test: /[\\/]node_modules[\\/](framer-motion|motion-dom|motion-utils)[\\/]/,
            },
            {
              name: 'vendor-stellar',
              test: /[\\/](node_modules[\\/]@stellar[\\/]freighter-api|packages[\\/]core[\\/]dist[\\/]esm[\\/](domains|decimals))[\\/]/,
            },
          ],
        },
      },
    },
  },
  server: {
    port: 5173,
    // Fail instead of drifting to 5174, which is the docs dev server.
    strictPort: true,
    // Media dropped into the app folder must not be watched. On Windows a
    // locked .mp4 makes the watcher throw EBUSY and kills the dev server.
    watch: {
      ignored: ['**/*.mp4', '**/*.mov', '**/*.webm', '**/*.mkv'],
    },
    proxy: {
      '/api': {
        target: 'http://localhost:3001',
        changeOrigin: true,
      },
    },
  },
})
