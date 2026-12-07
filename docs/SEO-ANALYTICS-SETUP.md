# SEO, Search Console, Bing and GA4 setup (`www.anchorcctp.dev`)

The repo ships the code-level configuration. The canonical origin is `https://www.anchorcctp.dev`; the apex host redirects to it.

- `apps/demo/public/robots.txt` allows `Bingbot`, `OAI-SearchBot`, `PerplexityBot`, `ClaudeBot`, `GPTBot`, `Google-Extended`, and `CCBot`. It lists both sitemaps.
- `apps/demo/public/sitemap.xml` lists the landing page and the docs home with `lastmod`.
- `apps/docs/.vitepress/config.mts` generates `https://www.anchorcctp.dev/docs/sitemap.xml` for every docs page, plus a canonical link and OG tags on each page.
- `apps/demo/public/llms.txt` is the concise Markdown index for language models.
- `apps/demo/public/llms-full.txt` holds the install, `receive()` config, CLI, and safety reference in one file.
- `apps/demo/index.html` sets the canonical URL, the meta description, OpenGraph and Twitter tags with a 1200x630 `og-image.png`, and a JSON-LD graph with `Organization`, `WebSite`, `WebPage`, `SoftwareApplication`, and `FAQPage`.
- `apps/demo/vite.config.js` adds `noindex, nofollow` on Vercel preview deployments, supports GSC and Bing verification meta tags at build time, and injects a static semantic shell into `#root` for crawlers that do not run JavaScript.
- `apps/demo/src/components/AnalyticsTracker.tsx` loads GA4 after interaction or five seconds, and sends `ai_referral_visit`, `scroll_depth`, `contact_email_click`, and `docs_click`.
- `vercel.json` redirects the apex host to `www` and sets the security and cache headers.

The FAQ copy appears in three places: `apps/demo/index.html` (JSON-LD), `apps/demo/src/components/FaqSection.tsx` (visible page), and the `STATIC_GEO_SHELL` in `apps/demo/vite.config.js`. Change all three together.

## 1. Domain and permanent redirects

1. Set `https://www.anchorcctp.dev` as the primary domain in Vercel.
2. Confirm `https://anchorcctp.dev/*` returns a permanent `301`/`308` redirect to `https://www.anchorcctp.dev/*`. The host redirect is in `vercel.json`.
3. After deploy, confirm `200 OK` on:
   - `https://www.anchorcctp.dev/robots.txt`
   - `https://www.anchorcctp.dev/sitemap.xml`
   - `https://www.anchorcctp.dev/docs/sitemap.xml`
   - `https://www.anchorcctp.dev/llms.txt`
   - `https://www.anchorcctp.dev/llms-full.txt`
   - `https://www.anchorcctp.dev/og-image.png`

## 2. Google Search Console (GSC)

1. Add a **Domain property** for `anchorcctp.dev` in Google Search Console.
2. Verify ownership with one of these methods:
   - **Recommended:** add the DNS `TXT` record (`google-site-verification=...`) at your DNS provider.
   - **HTML meta tag:** set `VITE_GSC_VERIFICATION=<token>` in the Vercel **Production** environment variables and redeploy. `vite.config.js` injects `<meta name="google-site-verification" ...>` into `index.html`.
3. Under **Sitemaps**, submit `https://www.anchorcctp.dev/sitemap.xml` and `https://www.anchorcctp.dev/docs/sitemap.xml`.
4. Use **URL Inspection > Request Indexing** for `https://www.anchorcctp.dev/` and `https://www.anchorcctp.dev/docs/`.

## 3. Bing Webmaster Tools (ChatGPT Search and Microsoft Copilot)

1. Sign in to Bing Webmaster Tools and select **Import from Google Search Console** for `anchorcctp.dev`.
2. For HTML meta tag verification, set `VITE_BING_VERIFICATION=<token>` in the Vercel **Production** environment variables and redeploy. `vite.config.js` injects `<meta name="msvalidate.01" ...>`.
3. Confirm both sitemaps are listed and active.

## 4. Google Analytics 4 (GA4)

1. Create a **Web Data Stream** for `https://www.anchorcctp.dev` in Google Analytics.
2. Copy the Measurement ID (`G-XXXXXXXXXX`).
3. Add `VITE_GA_MEASUREMENT_ID=G-XXXXXXXXXX` to the Vercel **Production** environment variables. Use Config visibility, not Secret.
4. Redeploy so the production bundle activates `AnalyticsTracker`.

## 5. Verification

Run `npm run build:site`, then check the built `apps/demo/dist/index.html`:

- one `<h1>` and the direct-answer paragraph appear inside `#root` without JavaScript;
- the canonical link points to `https://www.anchorcctp.dev/`;
- `og:image` points to `https://www.anchorcctp.dev/og-image.png` with width `1200` and height `630`;
- the JSON-LD block parses as one `@graph`.

Run Lighthouse on the preview build for mobile and desktop. The current baseline is Performance 97-98 mobile and 91-98 desktop, with Accessibility, Best Practices, and SEO at 100.
