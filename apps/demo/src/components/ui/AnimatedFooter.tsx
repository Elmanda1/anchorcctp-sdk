"use client";

import * as React from "react";
import { DOCS_URL } from "../../config/links";
import "./AnimatedFooter.css";

const MarqueeItem = () => (
  <div className="flex items-center space-x-12 px-6">
    <span>Anchor CCTP SDK</span> <span className="text-blue-500/60">✦</span>
    <span>Cross-Chain Native</span> <span className="text-cyan-500/60">✦</span>
    <span>Soroban Smart Contracts</span> <span className="text-blue-500/60">✦</span>
    <span>1:1 USDC Settlement</span> <span className="text-cyan-500/60">✦</span>
    <span>Built for Stellar</span> <span className="text-blue-500/60">✦</span>
  </div>
);

interface AnimatedFooterProps {
  onNavigate?: (page: 'home' | 'privacy' | 'terms' | 'support') => void;
}

/**
 * Site footer. Normal document flow, so the content stays visible on mobile
 * without the fixed curtain and scroll triggers the first version used.
 */
export function AnimatedFooter({ onNavigate }: AnimatedFooterProps) {
  const go = (page: 'home' | 'privacy' | 'terms' | 'support') => {
    onNavigate?.(page);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <footer
      data-footer-reveal
      className="relative w-full overflow-hidden border-t border-white/10 bg-[#05080f]"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(60%_60%_at_20%_0%,rgba(62,107,255,0.16)_0%,transparent_70%),radial-gradient(45%_45%_at_85%_100%,rgba(6,182,212,0.08)_0%,transparent_72%)]"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -bottom-8 left-1/2 -translate-x-1/2 whitespace-nowrap text-[18vw] font-black leading-none tracking-tighter text-white/[0.03] select-none"
      >
        ANCHORCCTP
      </div>

      <div className="footer-marquee relative z-10 overflow-hidden border-b border-white/10 bg-white/[0.02] py-3">
        <div className="flex w-max animate-footer-scroll-marquee text-[10px] font-bold uppercase tracking-[0.24em] text-slate-400 sm:text-xs">
          <MarqueeItem />
          <MarqueeItem />
        </div>
      </div>

      <div className="relative z-10 mx-auto w-full max-w-[1500px] px-6 py-14 sm:px-10 lg:px-16">
        <div className="grid gap-12 lg:grid-cols-12">
          <div className="lg:col-span-5">
            <button
              type="button"
              onClick={() => go('home')}
              className="flex cursor-pointer items-center gap-3 text-left"
            >
              <img
                src="/assets/img/final.svg"
                alt=""
                aria-hidden="true"
                width={30}
                height={40}
                className="h-10 w-auto drop-shadow-[0_0_18px_rgba(62,107,255,0.45)]"
              />
              <span className="text-lg font-black tracking-tight text-white">AnchorCCTP</span>
            </button>
            <p className="mt-5 max-w-sm text-sm leading-relaxed text-slate-400">
              Cross-chain USDC settlement for Stellar anchors. Open source, Iris-verified,
              and settled on Soroban.
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              <a
                href={DOCS_URL}
                className="footer-glass-pill rounded-full px-5 py-2.5 text-sm font-bold text-white"
              >
                Documentation
              </a>
              <a
                href="https://github.com/Elmanda1/anchorcctp-sdk"
                rel="noopener noreferrer"
                className="footer-glass-pill rounded-full px-5 py-2.5 text-sm font-bold text-white"
              >
                GitHub
              </a>
            </div>
          </div>

          <nav
            aria-label="Footer"
            className="grid grid-cols-2 gap-8 sm:grid-cols-3 lg:col-span-7"
          >
            <div>
              <p className="font-mono text-[10px] font-bold uppercase tracking-[0.2em] text-slate-500">
                Product
              </p>
              <ul className="mt-4 space-y-2.5 text-sm text-slate-400">
                <li>
                  <a href="#features" className="transition-colors hover:text-white">
                    How it works
                  </a>
                </li>
                <li>
                  <a href="#install" className="transition-colors hover:text-white">
                    Install
                  </a>
                </li>
                <li>
                  <a href="#faq" className="transition-colors hover:text-white">
                    FAQ
                  </a>
                </li>
                <li>
                  <a href="#catalog" className="transition-colors hover:text-white">
                    Demo catalog
                  </a>
                </li>
              </ul>
            </div>

            <div>
              <p className="font-mono text-[10px] font-bold uppercase tracking-[0.2em] text-slate-500">
                Documentation
              </p>
              <ul className="mt-4 space-y-2.5 text-sm text-slate-400">
                <li>
                  <a href={DOCS_URL} className="transition-colors hover:text-white">
                    Start here
                  </a>
                </li>
                <li>
                  <a
                    href={`${DOCS_URL}core/overview`}
                    className="transition-colors hover:text-white"
                  >
                    Core SDK
                  </a>
                </li>
                <li>
                  <a
                    href={`${DOCS_URL}cli/overview`}
                    className="transition-colors hover:text-white"
                  >
                    CLI
                  </a>
                </li>
                <li>
                  <a
                    href={`${DOCS_URL}domains/table`}
                    className="transition-colors hover:text-white"
                  >
                    Domain table
                  </a>
                </li>
              </ul>
            </div>

            <div>
              <p className="font-mono text-[10px] font-bold uppercase tracking-[0.2em] text-slate-500">
                Legal
              </p>
              <ul className="mt-4 space-y-2.5 text-sm text-slate-400">
                <li>
                  <button
                    type="button"
                    onClick={() => go('privacy')}
                    className="cursor-pointer transition-colors hover:text-white"
                  >
                    Privacy
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => go('terms')}
                    className="cursor-pointer transition-colors hover:text-white"
                  >
                    Terms
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => go('support')}
                    className="cursor-pointer transition-colors hover:text-white"
                  >
                    Support
                  </button>
                </li>
                <li>
                  <a
                    href={`${DOCS_URL}security/overview`}
                    className="transition-colors hover:text-white"
                  >
                    Security
                  </a>
                </li>
              </ul>
            </div>
          </nav>
        </div>

        <div className="mt-12 flex flex-col gap-2 border-t border-white/10 pt-6 text-xs text-slate-500 sm:flex-row sm:items-center sm:justify-between">
          <p>© 2026 AnchorCCTP SDK. MIT licensed.</p>
          <p>
            No independent security audit yet.{' '}
            <a href={`${DOCS_URL}security/overview`} className="text-slate-300 underline underline-offset-2 hover:text-white">
              Read the security policy
            </a>{' '}
            before handling real value.
          </p>
        </div>
      </div>
    </footer>
  );
}
