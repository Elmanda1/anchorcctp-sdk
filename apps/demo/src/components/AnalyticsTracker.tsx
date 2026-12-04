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

    const loadGtag = () => {
      if (document.querySelector(`script[src*="googletagmanager.com/gtag/js?id=${GA_ID}"]`)) {
        return;
      }
      window.dataLayer = window.dataLayer || [];
      window.gtag = function gtag(...args: unknown[]) {
        window.dataLayer?.push(args);
      };
      window.gtag('js', new Date());
      window.gtag('config', GA_ID, { anonymize_ip: true });

      const script = document.createElement('script');
      script.async = true;
      script.src = `https://www.googletagmanager.com/gtag/js?id=${GA_ID}`;
      document.head.appendChild(script);
    };

    const idleWindow = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    let idleId: number | undefined;
    let timerId: number | undefined;
    if (typeof idleWindow.requestIdleCallback === 'function') {
      idleId = idleWindow.requestIdleCallback(loadGtag, { timeout: 2500 });
    } else {
      timerId = window.setTimeout(loadGtag, 1500);
    }

    try {
      const ref = document.referrer;
      if (ref) {
        const host = new URL(ref).hostname.toLowerCase();
        const aiSource = AI_REFERRER_HOSTS.find(
          (item) => host === item || host.endsWith(`.${item}`),
        );
        if (aiSource) {
          window.gtag?.('event', 'ai_referral_visit', {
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
      const href = link.getAttribute('href') || '';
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
      if (idleId !== undefined && typeof idleWindow.cancelIdleCallback === 'function') {
        idleWindow.cancelIdleCallback(idleId);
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
    return () => window.removeEventListener('scroll', onScroll);
  }, [currentPage]);

  return null;
}
