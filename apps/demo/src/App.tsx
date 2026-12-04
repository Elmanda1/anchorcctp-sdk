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

  const handleConnectWallet = async () => {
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

  const scrollToDemo = () => {
    setActiveSection('catalog');
    document.getElementById('catalog')?.scrollIntoView({ behavior: 'smooth' });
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
        setActiveSection={setActiveSection}
        onNavigate={setCurrentPage}
      />

      <main className="relative z-10 w-full flex-grow flex flex-col pt-32 lg:pt-40 pb-16">
        {currentPage === 'home' && (
          <div className="w-full flex flex-col space-y-16">
            <HeroSection
              onExploreDemo={scrollToDemo}
              onExploreDocs={scrollToDocs}
            />
            <Suspense fallback={<div className="min-h-[1200px]" aria-hidden="true" />}>
              <CatalogSection
                wallet={wallet}
                onConnectWallet={handleConnectWallet}
              />
              <WorkflowSection />
              <FaqSection />
            </Suspense>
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

      <Suspense fallback={null}>
        <AnimatedFooter onNavigate={setCurrentPage} />
      </Suspense>
      <AnalyticsTracker currentPage={currentPage} />
    </div>
  );
}

export default App;
