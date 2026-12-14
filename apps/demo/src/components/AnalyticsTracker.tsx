import { useEffect } from 'react';

const GA_ID = (import.meta as unknown as { env?: Record<string, string | undefined> }).env
  ?.VITE_GA_MEASUREMENT_ID;
const SCROLL_THRESHOLDS = [25, 50, 75, 90] as const;
const AI_REFERRER_HOSTS = [
  'chatgpt.com',
  'chat.openai.com',
  'perplexity.ai',
  'claude.ai',
  'gemini.google.com',
  'copilot.microsoft.com',
];

declare global {
  interface Window {
    gtag?: (...args: unknown[]) => void;
    dataLayer?: unknown[];
  }
}

export function AnalyticsTracker({ currentPage }: { currentPage: string }) {
  useEffect(() => {
    if (!GA_ID) return;

    // Queue events immediately. The gtag script loads after interaction or a
    // five second fallback, so an event sent before load would otherwise drop.
    window.dataLayer = window.dataLayer ?? [];
    window.gtag = function gtag(...args: unknown[]) {
      window.dataLayer?.push(args);
    };
    // Re-read on each use: a third-party script may replace or remove `window.gtag`.
    const currentGtag = () => window.gtag;
    window.gtag('js', new Date());
    window.gtag('config', GA_ID, { anonymize_ip: true });

    const loadGtag = () => {
      if (document.querySelector(`script[src*="googletagmanager.com/gtag/js?id=${GA_ID}"]`)) {
        return;
      }

      const script = document.createElement('script');
      script.async = true;
      script.src = `https://www.googletagmanager.com/gtag/js?id=${GA_ID}`;
      document.head.appendChild(script);
    };

    let timerId: number | undefined;
    let interactionBound = false;
    const interactionEvents = ['pointerdown', 'keydown', 'scroll'] as const;

    const triggerLoad = () => {
      if (timerId !== undefined) {
        window.clearTimeout(timerId);
        timerId = undefined;
      }
      if (interactionBound) {
        for (const ev of interactionEvents) {
          window.removeEventListener(ev, triggerLoad);
        }
        interactionBound = false;
      }
      loadGtag();
    };

    const scheduleFallback = () => {
      timerId = window.setTimeout(triggerLoad, 5000);
    };

    interactionBound = true;
    for (const ev of interactionEvents) {
      window.addEventListener(ev, triggerLoad, { once: true, passive: true });
    }
    if (document.readyState === 'complete') {
      scheduleFallback();
    } else {
      window.addEventListener('load', scheduleFallback, { once: true });
    }

    try {
      const ref = document.referrer;
      if (ref) {
        const host = new URL(ref).hostname.toLowerCase();
        const aiSource = AI_REFERRER_HOSTS.find(
          (item) => host === item || host.endsWith(`.${item}`),
        );
        if (aiSource) {
          currentGtag()?.('event', 'ai_referral_visit', {
            ai_source: aiSource,
            landing_path: window.location.pathname,
          });
        }
      }
    } catch {
      // Ignore malformed referrer URLs
    }

    const onDocumentClick = (event: MouseEvent) => {
      const link = (event.target as HTMLElement | null)?.closest('a[href]') as
        | HTMLAnchorElement
        | null;
      if (!link) return;
      const href = link.getAttribute('href') ?? '';
      if (href.startsWith('mailto:')) {
        window.gtag?.('event', 'contact_email_click', {
          link_url: href,
          page_path: window.location.pathname,
        });
      } else if (href.includes('/docs')) {
        window.gtag?.('event', 'docs_click', {
          link_url: href,
          page_path: window.location.pathname,
        });
      }
    };

    document.addEventListener('click', onDocumentClick, { passive: true });
    return () => {
      document.removeEventListener('click', onDocumentClick);
      window.removeEventListener('load', scheduleFallback);
      if (interactionBound) {
        for (const ev of interactionEvents) {
          window.removeEventListener(ev, triggerLoad);
        }
      }
      if (timerId !== undefined) {
        window.clearTimeout(timerId);
      }
    };
  }, []);

  useEffect(() => {
    if (!GA_ID) return;
    const triggered = new Set<number>();

    const onScroll = () => {
      const docHeight = document.documentElement.scrollHeight - window.innerHeight;
      if (docHeight <= 0) return;
      const percent = Math.min(100, Math.round((window.scrollY / docHeight) * 100));
      for (const threshold of SCROLL_THRESHOLDS) {
        if (percent >= threshold && !triggered.has(threshold)) {
          triggered.add(threshold);
          window.gtag?.('event', 'scroll_depth', {
            percent_scrolled: threshold,
            page_path: `${window.location.pathname}#${currentPage}`,
          });
        }
      }
    };

    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
    return () => { window.removeEventListener('scroll', onScroll); };
  }, [currentPage]);

  return null;
}
