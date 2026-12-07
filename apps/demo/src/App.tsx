import React, { useState, useEffect, useRef, Suspense, lazy } from 'react';
import type Lenis from 'lenis';
import { AnimatedNavbar } from './components/ui/AnimatedNavbar';
import { Reveal } from './components/ui/Reveal';
import { HeroSection } from './components/HeroSection';
import type { WalletState } from './wallet/freighter';
import { AnalyticsTracker } from './components/AnalyticsTracker';
import { DOCS_URL } from './config/links';

const FaultyTerminal = lazy(() => import('./components/ui/FaultyTerminal'));
const GhostFibers = lazy(() => import('./components/GhostFibers/GhostFibers'));

const CatalogSection = lazy(() =>
  import('./components/CatalogSection').then((m) => ({ default: m.CatalogSection })),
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
  const [compact] = useState<boolean>(
    () => typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches,
  );
  const [engaged, setEngaged] = useState(false);
  // Phones get the lighter fiber layer; wide screens get both. Reduced-motion
  // clients keep the CSS gradient only.
  const [backdrop] = useState<'static' | 'light' | 'full'>(() => {
    if (typeof window === 'undefined') return 'static';
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return 'static';
    return window.matchMedia('(min-width: 768px)').matches ? 'full' : 'light';
  });
  const lenisRef = useRef<Lenis | null>(null);

  // The shader backdrop is decorative and expensive to initialize. Mount it on
  // the first real pointer/scroll/key intent, so the landing paint stays cheap
  // and the CSS gradient carries the first view.
  useEffect(() => {
    const engage = () => setEngaged(true);
    window.addEventListener('pointermove', engage, { once: true, passive: true });
    window.addEventListener('scroll', engage, { once: true, passive: true });
    window.addEventListener('keydown', engage, { once: true });
    window.addEventListener('touchstart', engage, { once: true, passive: true });
    return () => {
      window.removeEventListener('pointermove', engage);
      window.removeEventListener('scroll', engage);
      window.removeEventListener('keydown', engage);
      window.removeEventListener('touchstart', engage);
    };
  }, []);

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

      import('lenis').then(({ default: LenisCtor }) => {
        if (cancelled) return;
        const lenis = new LenisCtor({
          lerp: 0.045,
          smoothWheel: true,
          wheelMultiplier: 0.9,
          touchMultiplier: 1.4,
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

    const sectionIds = ['hero', 'catalog', 'features', 'install', 'faq'];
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

    const unlock = () => setBelowFoldReady(true);
    const onScroll = () => {
      if (window.scrollY > 20) unlock();
    };

    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('pointerdown', unlock, { once: true, passive: true });
    window.addEventListener('keydown', unlock, { once: true });

    let timerId: number | undefined;
    const scheduleFallback = () => {
      timerId = window.setTimeout(unlock, 4000);
    };
    if (document.readyState === 'complete') {
      scheduleFallback();
    } else {
      window.addEventListener('load', scheduleFallback, { once: true });
    }

    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
      window.removeEventListener('load', scheduleFallback);
      if (timerId !== undefined) window.clearTimeout(timerId);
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
        <div className="studio-bg-fallback absolute inset-0" />
        {engaged && backdrop !== 'static' && (
          <Suspense fallback={null}>
            {backdrop === 'full' && (
              <FaultyTerminal
                dpr={1.25}
                tint="#3E6BFF"
                glyphs="blocks"
                scale={1.5}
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
            )}
            <GhostFibers
              dpr={compact ? 1 : 1.25}
              className="absolute inset-0 h-full w-full opacity-75"
              glowColor="#3E6BFF"
              lineColor="#DCE8FF"
              secondaryColor="#06B6D4"
              gradient="depth"
              layers={compact ? 2 : 3}
              waves={1}
              twist={1.15}
              volume={0.65}
              spread={1}
              scale={1}
              rotation={16}
              perspective={0.6}
              threads={compact ? 40 : 60}
              density={1}
              thickness={1}
              fiberStyle="dots"
              tips={0.25}
              foldGlow={1}
              speed={0.42}
              flow={0.35}
              rollSpeed={0.12}
              depthOfField={0.8}
              focusDepth={0}
              particles={compact ? 0.15 : 0.35}
              sparkle={0.4}
              glow={0.5}
              brightness={0.75}
              vignette={0.45}
              grain={0.03}
              mouseInteraction
              hoverEffect="focus"
              mouseStrength={0.85}
              pulseOnClick
              intro
            />
          </Suspense>
        )}
      </div>

      <AnimatedNavbar
        wallet={wallet}
        onConnect={handleConnectWallet}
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
                <Reveal>
                  <CatalogSection
                    wallet={wallet}
                    onConnectWallet={handleConnectWallet}
                  />
                </Reveal>
                <Reveal>
                  <WorkflowSection />
                </Reveal>
                <Reveal>
                  <InstallSection />
                </Reveal>
                <Reveal>
                  <FaqSection />
                </Reveal>
              </Suspense>
            ) : (
              <div id="catalog" className="min-h-[1200px]" aria-hidden="true" />
            )}
          </div>
        )}
        {currentPage === 'privacy' && (
          <div className="w-full">
            <Suspense fallback={null}>
              <Reveal>
                <PrivacyPolicyPage onNavigate={setCurrentPage} />
              </Reveal>
            </Suspense>
          </div>
        )}
        {currentPage === 'terms' && (
          <div className="w-full">
            <Suspense fallback={null}>
              <Reveal>
                <TermsOfServicePage onNavigate={setCurrentPage} />
              </Reveal>
            </Suspense>
          </div>
        )}
        {currentPage === 'support' && (
          <div className="w-full">
            <Suspense fallback={null}>
              <Reveal>
                <SupportPage onNavigate={setCurrentPage} />
              </Reveal>
            </Suspense>
          </div>
        )}
      </main>

      {belowFoldReady && (
        <Suspense fallback={null}>
          <AnimatedFooter onNavigate={setCurrentPage} />
        </Suspense>
      )}
      <AnalyticsTracker currentPage={currentPage} />
    </div>
  );
}

export default App;
