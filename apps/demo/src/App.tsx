import React, { useState, useEffect, Suspense, lazy } from 'react';
import { AnimatedNavbar } from './components/ui/AnimatedNavbar';
import { HeroSection } from './components/HeroSection';
import { WalletState, connectFreighter } from './wallet/freighter';
import { AnalyticsTracker } from './components/AnalyticsTracker';

const CatalogSection = lazy(() =>
  import('./components/CatalogSection').then((m) => ({ default: m.CatalogSection })),
);
const WorkflowSection = lazy(() =>
  import('./components/WorkflowSection').then((m) => ({ default: m.WorkflowSection })),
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
      timerId = window.setTimeout(unlock, 6500);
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
    const res = await connectFreighter();
    setWallet(res);
  };

  useEffect(() => {
    connectFreighter({ silent: true }).then((res) => {
      if (res.connected) {
        setWallet(res);
      }
    });
  }, []);

  const handleSetActiveSection = (section: string) => {
    setBelowFoldReady(true);
    setActiveSection(section);
    requestAnimationFrame(() => {
      document.getElementById(section)?.scrollIntoView({ behavior: 'smooth' });
    });
  };

  const scrollToDemo = () => {
    handleSetActiveSection('catalog');
  };

  const scrollToDocs = () => {
    const url =
      (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_DOCS_URL ??
      '/docs/';
    window.open(url, '_blank', 'noreferrer');
  };

  return (
    <div className="relative min-h-screen flex flex-col bg-[#070C18] text-slate-100 selection:bg-[#3E6BFF] selection:text-white bg-grid-lines font-sans">
      <div className="bg-mesh-glow">
        <div className="bg-blob-1" />
        <div className="bg-blob-2" />
      </div>

      <AnimatedNavbar
        wallet={wallet}
        onConnect={handleConnectWallet}
        activeSection={activeSection}
        setActiveSection={handleSetActiveSection}
        onNavigate={(page) => {
          setBelowFoldReady(true);
          setCurrentPage(page);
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
                <CatalogSection
                  wallet={wallet}
                  onConnectWallet={handleConnectWallet}
                />
                <WorkflowSection />
                <FaqSection />
              </Suspense>
            ) : (
              <div id="catalog" className="min-h-[1200px]" aria-hidden="true" />
            )}
          </div>
        )}
        {currentPage === 'privacy' && (
          <div className="w-full">
            <Suspense fallback={null}>
              <PrivacyPolicyPage onNavigate={setCurrentPage} />
            </Suspense>
          </div>
        )}
        {currentPage === 'terms' && (
          <div className="w-full">
            <Suspense fallback={null}>
              <TermsOfServicePage onNavigate={setCurrentPage} />
            </Suspense>
          </div>
        )}
        {currentPage === 'support' && (
          <div className="w-full">
            <Suspense fallback={null}>
              <SupportPage onNavigate={setCurrentPage} />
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
