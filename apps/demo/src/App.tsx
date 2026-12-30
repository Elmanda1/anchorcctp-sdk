import { useState, useEffect, useRef, Suspense, lazy } from 'react';
import type Lenis from 'lenis';
import { AnimatedNavbar } from './components/ui/AnimatedNavbar';
import { Reveal } from './components/ui/Reveal';
import { SectionBoundary } from './components/ui/SectionBoundary';
import { HeroSection } from './components/HeroSection';
import type { WalletState } from './wallet/freighter';
import { AnalyticsTracker } from './components/AnalyticsTracker';
import { DOCS_URL } from './config/links';

const FaultyTerminal = lazy(() => import('./components/ui/FaultyTerminal'));

const CatalogSection = lazy(() =>
  import('./components/CatalogSection').then((m) => ({ default: m.CatalogSection })),
);
const OutboundPanel = lazy(() =>
  import('./components/OutboundPanel').then((m) => ({ default: m.OutboundPanel })),
);
const RelayPanel = lazy(() =>
  import('./components/RelayPanel').then((m) => ({ default: m.RelayPanel })),
);
const WorkflowSection = lazy(() =>
  import('./components/WorkflowSection').then((m) => ({ default: m.WorkflowSection })),
);
const InstallSection = lazy(() =>
  import('./components/InstallSection').then((m) => ({ default: m.InstallSection })),
);
const FaqSection = lazy(() =>
  import('./components/FaqSection').then((m) => ({ default: m.FaqSection })),
);
const AnimatedFooter = lazy(() =>
  import('./components/ui/AnimatedFooter').then((m) => ({ default: m.AnimatedFooter })),
);
const PrivacyPolicyPage = lazy(() =>
  import('./components/PrivacyPolicyPage').then((m) => ({ default: m.PrivacyPolicyPage })),
);
const TermsOfServicePage = lazy(() =>
  import('./components/TermsOfServicePage').then((m) => ({ default: m.TermsOfServicePage })),
);
const SupportPage = lazy(() =>
  import('./components/SupportPage').then((m) => ({ default: m.SupportPage })),
);

export function App() {
  const [wallet, setWallet] = useState<WalletState>({
    connected: false,
    address: null,
  });
  const [activeSection, setActiveSection] = useState<string>('hero');
  const [currentPage, setCurrentPage] = useState<'home' | 'privacy' | 'terms' | 'support'>('home');
  const [belowFoldReady, setBelowFoldReady] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return Boolean(window.location.hash && window.location.hash !== '#hero');
  });
  const [shaderAllowed] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
    return window.matchMedia('(min-width: 768px)').matches;
  });
  const [shaderReady, setShaderReady] = useState(false);
  const lenisRef = useRef<Lenis | null>(null);

  // Mount the background shader only after a genuine interaction. Its first
  // compile costs hundreds of ms on the main thread, which Lighthouse counts as
  // TBT; the CSS `.landing-backdrop` already covers the hero until then. Scroll
  // is excluded on purpose: automated/trace scrolls must not trigger the work.
  useEffect(() => {
    if (!shaderAllowed) return;
    function onPointerMove(event: PointerEvent) {
      if (event.movementX === 0 && event.movementY === 0) return;
      start();
    }
    function start() {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerdown', start);
      window.removeEventListener('wheel', start);
      window.removeEventListener('keydown', start);
      window.removeEventListener('touchstart', start);
      setShaderReady(true);
    }
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    window.addEventListener('pointerdown', start, { passive: true });
    window.addEventListener('wheel', start, { passive: true });
    window.addEventListener('keydown', start);
    window.addEventListener('touchstart', start, { passive: true });
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerdown', start);
      window.removeEventListener('wheel', start);
      window.removeEventListener('keydown', start);
      window.removeEventListener('touchstart', start);
    };
  }, [shaderAllowed]);

  // Smooth scrolling is only needed once the visitor scrolls. Loading Lenis at
  // mount costs a request plus ~280 ms of scripting before the page is idle.
  useEffect(() => {
    if (typeof window === 'undefined') return;

    let cancelled = false;
    let rafId = 0;
    let started = false;

    const events = ['wheel', 'touchstart', 'scroll', 'keydown'] as const;
    const remove = () => {
      for (const event of events) window.removeEventListener(event, start);
    };

    function start() {
      if (started) return;
      started = true;
      remove();

      void import('lenis').then(({ default: LenisCtor }) => {
        if (cancelled) return;
        const lenis = new LenisCtor({
          lerp: 0.12,
          smoothWheel: true,
          wheelMultiplier: 1.0,
          touchMultiplier: 1.3,
        });
        lenisRef.current = lenis;

        const raf = (time: number) => {
          if (cancelled) return;
          lenis.raf(time);
          rafId = requestAnimationFrame(raf);
        };
        rafId = requestAnimationFrame(raf);
      });
    }

    for (const event of events) {
      window.addEventListener(event, start, { passive: true, once: true });
    }

    return () => {
      cancelled = true;
      remove();
      if (rafId) cancelAnimationFrame(rafId);
      lenisRef.current?.destroy();
      lenisRef.current = null;
    };
  }, []);

  useEffect(() => {
    lenisRef.current?.resize();
  }, [belowFoldReady, currentPage]);

  // Drive the navbar highlight and the background mood from scroll position,
  // not only from nav clicks, so both react while scrolling.
  useEffect(() => {
    if (currentPage !== 'home') return;

    const sectionIds = ['hero', 'catalog', 'send', 'relay', 'features', 'install', 'faq'];
    let rafId = 0;

    const update = () => {
      rafId = 0;
      const pivot = window.scrollY + window.innerHeight * 0.35;
      let next = 'hero';
      for (const id of sectionIds) {
        const el = document.getElementById(id);
        if (!el) continue;
        const top = el.getBoundingClientRect().top + window.scrollY;
        if (top <= pivot) next = id;
      }
      setActiveSection((prev) => (prev === next ? prev : next));
    };

    const onScroll = () => {
      if (rafId) return;
      rafId = requestAnimationFrame(update);
    };

    window.addEventListener('scroll', onScroll, { passive: true });
    update();

    return () => {
      window.removeEventListener('scroll', onScroll);
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [currentPage, belowFoldReady]);

  useEffect(() => {
    if (belowFoldReady) return;

    const unlock = () => { setBelowFoldReady(true); };
    const onScroll = () => {
      if (window.scrollY > 20) unlock();
    };

    // Load below-the-fold chunks only when the visitor actually engages. The
    // old 4s timer pulled the Stellar SDK and the second shader while the hero
    // was still the only thing on screen, which showed up as unused JS + TBT.
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('pointerdown', unlock, { once: true, passive: true });
    window.addEventListener('keydown', unlock, { once: true });
    window.addEventListener('focusin', unlock, { once: true });

    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
      window.removeEventListener('focusin', unlock);
    };
  }, [belowFoldReady]);

  const handleConnectWallet = async () => {
    setBelowFoldReady(true);
    const { connectFreighter } = await import('./wallet/freighter');
    const res = await connectFreighter();
    setWallet(res);
  };

  const handleSetActiveSection = (section: string) => {
    setBelowFoldReady(true);
    setActiveSection(section);
    requestAnimationFrame(() => {
      const target = document.getElementById(section);
      if (!target) return;
      if (lenisRef.current) {
        lenisRef.current.scrollTo(target, { offset: -24 });
      } else {
        target.scrollIntoView({ behavior: 'smooth' });
      }
    });
  };

  const scrollToDemo = () => {
    window.gtag?.('event', 'demo_cta_click', {
      link_url: '#catalog',
      page_path: window.location.pathname,
    });
    handleSetActiveSection('catalog');
  };

  const scrollToDocs = () => {
    window.gtag?.('event', 'docs_click', {
      link_url: DOCS_URL,
      page_path: window.location.pathname,
    });
    window.open(DOCS_URL, '_blank', 'noreferrer');
  };

  return (
    <div
      id="hero"
      className="relative min-h-screen flex flex-col bg-[#070C18] text-slate-100 selection:bg-[#3E6BFF] selection:text-white font-sans"
    >
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-0 overflow-hidden">
        <div className="landing-backdrop absolute inset-0" />
        {shaderAllowed && shaderReady && (
          <SectionBoundary fallback={null}>
            <Suspense fallback={null}>
              <FaultyTerminal
                dpr={1}
                pageLoadAnimation={false}
                tint="#3E6BFF"
                glyphs="blocks"
                scale={1.4}
                digitSize={1.25}
                timeScale={0.3}
                brightness={0.22}
                glow={0.35}
                persistence={0.45}
                mouseStrength={0.25}
                mouseGlow={0.45}
                curvature={0.08}
                vignette={0.45}
                clickEffect="degauss"
                className="h-full w-full opacity-65"
              />
            </Suspense>
          </SectionBoundary>
        )}
      </div>

      <AnimatedNavbar
        wallet={wallet}
        onConnect={() => { void handleConnectWallet(); }}
        activeSection={activeSection}
        setActiveSection={handleSetActiveSection}
        onNavigate={(page) => {
          setBelowFoldReady(true);
          setCurrentPage(page);
          lenisRef.current?.scrollTo(0, { immediate: true });
        }}
      />

      <main className="relative z-10 w-full flex-grow flex flex-col pt-32 lg:pt-40 pb-16">
        {currentPage === 'home' && (
          <div className="w-full flex flex-col space-y-16">
            <HeroSection
              onExploreDemo={scrollToDemo}
              onExploreDocs={scrollToDocs}
            />
            {belowFoldReady ? (
              <Suspense fallback={<div id="catalog" className="min-h-[1200px]" aria-hidden="true" />}>
                <SectionBoundary>
                  <Reveal>
                    <CatalogSection
                      wallet={wallet}
                      onConnectWallet={() => { void handleConnectWallet(); }}
                    />
                  </Reveal>
                </SectionBoundary>
                <SectionBoundary>
                  <Reveal>
                    <OutboundPanel
                      wallet={wallet}
                      onConnectWallet={() => { void handleConnectWallet(); }}
                    />
                  </Reveal>
                </SectionBoundary>
                <SectionBoundary>
                  <Reveal>
                    <RelayPanel />
                  </Reveal>
                </SectionBoundary>
                <SectionBoundary>
                  <Reveal>
                    <WorkflowSection />
                  </Reveal>
                </SectionBoundary>
                <SectionBoundary>
                  <Reveal>
                    <InstallSection />
                  </Reveal>
                </SectionBoundary>
                <SectionBoundary>
                  <Reveal>
                    <FaqSection />
                  </Reveal>
                </SectionBoundary>
              </Suspense>
            ) : (
              <div id="catalog" className="min-h-[1200px]" aria-hidden="true" />
            )}
          </div>
        )}
        {currentPage === 'privacy' && (
          <div className="w-full">
            <Suspense fallback={null}>
              <SectionBoundary>
                <Reveal>
                  <PrivacyPolicyPage onNavigate={setCurrentPage} />
                </Reveal>
              </SectionBoundary>
            </Suspense>
          </div>
        )}
        {currentPage === 'terms' && (
          <div className="w-full">
            <Suspense fallback={null}>
              <SectionBoundary>
                <Reveal>
                  <TermsOfServicePage onNavigate={setCurrentPage} />
                </Reveal>
              </SectionBoundary>
            </Suspense>
          </div>
        )}
        {currentPage === 'support' && (
          <div className="w-full">
            <Suspense fallback={null}>
              <SectionBoundary>
                <Reveal>
                  <SupportPage onNavigate={setCurrentPage} />
                </Reveal>
              </SectionBoundary>
            </Suspense>
          </div>
        )}
      </main>

      {belowFoldReady && (
        <SectionBoundary>
          <Suspense fallback={null}>
            <AnimatedFooter onNavigate={setCurrentPage} />
          </Suspense>
        </SectionBoundary>
      )}
      <AnalyticsTracker currentPage={currentPage} />
    </div>
  );
}

export default App;
