import { defineConfig } from 'vitepress';

const SITE_DESCRIPTION =
  'Accept USDC from any CCTP-connected chain on Stellar with a single function call.';
const SITE_URL = 'https://www.anchorcctp.dev';
const DEMO_URL =
  process.env.NODE_ENV === 'development'
    ? 'http://localhost:5173/'
    : (process.env.VITE_DEMO_URL ?? 'https://www.anchorcctp.dev/');

export default defineConfig({
  title: 'AnchorCCTP Docs',
  titleTemplate: ':title | AnchorCCTP Docs',
  description: SITE_DESCRIPTION,
  base: '/docs/',
  appearance: 'force-dark',
  cleanUrls: true,
  vite: {
    // Keep page paths as Vite emits them. Realpath lowercases/uppercases the
    // drive differently than rolldown's chunk ids on Windows, so the SSG
    // page-chunk lookup misses and rendering fails.
    resolve: { preserveSymlinks: true },
    // The demo hardcodes 5174 for docs links. Fail if it is busy instead of
    // silently moving to 5177 and breaking every Docs link.
    server: { port: 5174, strictPort: true },
  },
  sitemap: {
    hostname: SITE_URL,
    // VitePress writes root-relative paths; the docs site is mounted at /docs/.
    transformItems: (items) =>
      items.map((item) => {
        const pathname = item.url.startsWith('http') ? new URL(item.url).pathname : item.url;
        const path = pathname.startsWith('/') ? pathname : `/${pathname}`;
        return { ...item, url: `${SITE_URL}/docs${path}` };
      }),
  },
  transformHead({ pageData }) {
    const rel = pageData.relativePath
      .replace(/(^|\/)index\.md$/, '$1')
      .replace(/\.md$/, '');
    const canonical = `${SITE_URL}/docs/${rel}`;
    const title = pageData.frontmatter.title ?? pageData.title;
    return [
      ['link', { rel: 'canonical', href: canonical }],
      ['meta', { property: 'og:url', content: canonical }],
      [
        'meta',
        {
          property: 'og:title',
          content: title
            ? title.includes('AnchorCCTP')
              ? title
              : `${title} | AnchorCCTP Docs`
            : 'AnchorCCTP Docs',
        },
      ],
      [
        'meta',
        {
          property: 'og:description',
          content: pageData.description || SITE_DESCRIPTION,
        },
      ],
      ['meta', { property: 'og:image', content: `${SITE_URL}/og-image.png` }],
      ['meta', { property: 'og:image:width', content: '1200' }],
      ['meta', { property: 'og:image:height', content: '630' }],
      ['meta', { name: 'twitter:card', content: 'summary_large_image' }],
      ['meta', { name: 'twitter:image', content: `${SITE_URL}/og-image.png` }],
      ['meta', { name: 'robots', content: 'index, follow, max-image-preview:large' }],
    ];
  },
  head: [
    ['link', { rel: 'icon', type: 'image/svg+xml', href: '/docs/assets/img/final.svg' }],
    [
      'link',
      {
        rel: 'preload',
        as: 'font',
        type: 'font/woff2',
        href: '/docs/fonts/plus-jakarta-sans-latin.woff2',
        crossorigin: '',
      },
    ],
    [
      'link',
      {
        rel: 'preload',
        as: 'font',
        type: 'font/woff2',
        href: '/docs/fonts/jetbrains-mono-latin.woff2',
        crossorigin: '',
      },
    ],
    ['meta', { name: 'theme-color', content: '#070C18' }],
    ['meta', { property: 'og:type', content: 'website' }],
    ['meta', { property: 'og:site_name', content: 'AnchorCCTP Docs' }],
  ],
  themeConfig: {
    logo: '/assets/img/final.svg',
    siteTitle: 'AnchorCCTP Docs',
    socialLinks: [{ icon: 'github', link: 'https://github.com/Elmanda1/anchorcctp-sdk' }],
    search: { provider: 'local' },
    nav: [
      { text: 'Guide', link: '/overview/what' },
      { text: 'CLI', link: '/cli/overview' },
      { text: 'Core', link: '/core/overview' },
      { text: 'Relay', link: '/relay/overview' },
      { text: 'SEP-CCTP', link: '/sep/overview' },
      { text: 'Demo', link: DEMO_URL },
    ],
    sidebar: [
      {
        text: 'Overview',
        collapsed: true,
        items: [
          { text: 'What is AnchorCCTP', link: '/overview/what' },
          { text: 'Why it exists', link: '/overview/why' },
          { text: 'How it works', link: '/overview/how-it-works' },
        ],
      },
      {
        text: 'Getting started',
        collapsed: true,
        items: [
          { text: 'Requirements', link: '/start/requirements' },
          { text: 'Try it in one command', link: '/start/try-it' },
          { text: 'Quick setup', link: '/start/quick-setup' },
        ],
      },
      {
        text: 'Install',
        collapsed: true,
        items: [
          { text: 'Packages', link: '/install/packages' },
          { text: 'From source', link: '/install/from-source' },
          { text: 'Verify the install', link: '/install/verify' },
        ],
      },
      {
        text: 'CLI guide',
        collapsed: true,
        items: [
          { text: 'Overview', link: '/cli/overview' },
          { text: 'init', link: '/cli/init' },
          { text: 'listen', link: '/cli/listen' },
          { text: 'verify', link: '/cli/verify' },
          { text: 'domains', link: '/cli/domains' },
          { text: 'hook', link: '/cli/hook' },
          { text: 'send', link: '/cli/send' },
          { text: 'Exit codes', link: '/cli/exit-codes' },
          { text: 'Reading output', link: '/cli/reading-output' },
        ],
      },
      {
        text: 'Core guide',
        collapsed: true,
        items: [
          { text: 'Overview', link: '/core/overview' },
          { text: 'Install & usage', link: '/core/install-usage' },
          { text: 'Attestation polling', link: '/core/attestation' },
          { text: 'Decimals & dust', link: '/core/decimals-dust' },
          { text: 'Forwarder & addresses', link: '/core/forwarder' },
          { text: 'Trustlines', link: '/core/trustline' },
          { text: 'Replay protection', link: '/core/replay' },
          { text: 'Non-EVM sources', link: '/core/non-evm-sources' },
          { text: 'Hooks', link: '/core/hooks' },
          { text: 'Outbound send', link: '/core/send' },
          { text: 'Fast transfers', link: '/core/fast-transfers' },
          { text: 'Events & errors', link: '/core/events-errors' },
        ],
      },
      {
        text: 'Relay',
        collapsed: true,
        items: [
          { text: 'Overview', link: '/relay/overview' },
          { text: 'Webhooks', link: '/relay/webhooks' },
          { text: 'SEP and Anchor Platform', link: '/relay/sep' },
          { text: 'Operating', link: '/relay/operating' },
        ],
      },
      {
        text: 'Demo',
        collapsed: true,
        items: [
          { text: 'Overview', link: '/demo/overview' },
          { text: 'Freighter', link: '/demo/freighter' },
          { text: 'Vercel API', link: '/demo/vercel-api' },
        ],
      },
      {
        text: 'Configuration',
        collapsed: true,
        items: [
          { text: 'Overview', link: '/configuration/overview' },
          { text: 'Networks', link: '/configuration/networks' },
          { text: 'Keys & secrets', link: '/configuration/keys' },
          { text: 'testnet:auto', link: '/configuration/testnet-auto' },
        ],
      },
      {
        text: 'Domain catalogue',
        collapsed: true,
        items: [
          { text: 'Overview', link: '/domains/overview' },
          { text: 'Domain table', link: '/domains/table' },
        ],
      },
      {
        text: 'SEP-CCTP',
        collapsed: true,
        items: [{ text: 'Specification', link: '/sep/overview' }],
      },
      {
        text: 'Security',
        collapsed: true,
        items: [
          { text: 'Policy', link: '/security/overview' },
          { text: 'Audit status', link: '/security/audit-status' },
        ],
      },
      {
        text: 'Reference',
        collapsed: true,
        items: [
          { text: 'Migration guide', link: '/migration' },
          { text: 'Evidence', link: '/evidence' },
        ],
      },
    ],
    footer: {
      message: 'No independent security audit yet. <a href="/docs/security/overview">Security policy</a> &middot; <a href="https://github.com/Elmanda1/anchorcctp-sdk" rel="noopener noreferrer">GitHub</a> &middot; <a href="https://www.anchorcctp.dev/">Demo</a>',
      copyright: 'AnchorCCTP SDK',
    },
  },
});


