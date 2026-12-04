"use client";

import * as React from "react";
import { List, Wallet } from "@phosphor-icons/react";
import { cn } from "../../lib/utils";
import { WalletState } from "../../wallet/freighter";

interface AnimatedNavProps {
  wallet?: WalletState;
  onConnect?: () => void;
  activeSection?: string;
  setActiveSection?: (s: string) => void;
  onNavigate?: (page: 'home' | 'privacy' | 'terms' | 'support') => void;
}

const navItems = [
  { name: "Home", href: "#hero", id: "hero" },
  { name: "How to use", href: "#catalog", id: "catalog" },
  { name: "How It Works", href: "#features", id: "features" },
  { name: "FAQ", href: "#faq", id: "faq" },
];

const EXPAND_SCROLL_THRESHOLD = 80;

const DOCS_URL: string =
  (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_DOCS_URL ??
  '/docs/';

export function AnimatedNavbar({ wallet, onConnect, activeSection, setActiveSection, onNavigate }: AnimatedNavProps) {
  const [isExpanded, setExpanded] = React.useState(true);
  const [isAtFooter, setAtFooter] = React.useState(false);

  const lastScrollY = React.useRef(0);
  const scrollPositionOnCollapse = React.useRef(0);

  React.useEffect(() => {
    const onScroll = () => {
      const latest = window.scrollY;
      const previous = lastScrollY.current;
      const atBottom = window.innerHeight + latest >= document.body.offsetHeight - 200;

      setAtFooter(atBottom);
      setExpanded((curr) => {
        if (atBottom) {
          scrollPositionOnCollapse.current = latest;
          return false;
        }
        if (curr && latest > previous && latest > 150) {
          scrollPositionOnCollapse.current = latest;
          return false;
        }
        if (!curr && !atBottom && latest < previous && scrollPositionOnCollapse.current - latest > EXPAND_SCROLL_THRESHOLD) {
          return true;
        }
        return curr;
      });

      lastScrollY.current = latest;
    };

    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  const handleNavClick = (e: React.MouseEvent) => {
    if (!isExpanded) {
      e.preventDefault();
      setExpanded(true);
    }
  };

  return (
    <nav
      aria-label="Primary navigation"
      onClick={handleNavClick}
      style={{ opacity: isAtFooter ? 0 : 1 }}
      className={cn(
        "fixed top-6 z-50 flex items-center justify-between overflow-hidden rounded-full border border-slate-800/90 bg-slate-900/95 shadow-2xl backdrop-blur-xl h-14 sm:h-16 transition-all duration-300 max-w-[92vw]",
        isExpanded
          ? "left-1/2 -translate-x-1/2 w-auto px-6 sm:px-8"
          : "left-8 translate-x-0 w-14 cursor-pointer justify-center px-0 h-14 hover:scale-110 active:scale-95"
      )}
    >
      <div
        className={cn(
          "flex-shrink-0 flex items-center font-semibold cursor-pointer pr-2 transition-all duration-200",
          !isExpanded && "opacity-0 scale-75 pointer-events-none"
        )}
        onClick={() => {
          onNavigate?.('home');
          setActiveSection?.('hero');
          document.getElementById('hero')?.scrollIntoView({ behavior: 'smooth' });
        }}
      >
        <img src="/assets/img/final.svg" alt="Anchor CCTP Logo" width={28} height={28} className="h-7 w-7 object-contain" />
      </div>

      <div
        className={cn(
          "flex items-center gap-1 sm:gap-3 px-2 sm:px-4 transition-opacity duration-200",
          !isExpanded && "pointer-events-none opacity-0"
        )}
      >
        {navItems.map((item) => (
          <a
            key={item.name}
            href={item.href}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setActiveSection?.(item.id);
              document.getElementById(item.id)?.scrollIntoView({ behavior: 'smooth' });
            }}
            className={cn(
              "text-xs sm:text-sm font-extrabold transition-all px-4 py-2 rounded-full cursor-pointer whitespace-nowrap",
              activeSection === item.id
                ? "text-white bg-[#2553E8] shadow-sm"
                : "text-slate-300 hover:text-white hover:bg-slate-800/60"
            )}
          >
            {item.name}
          </a>
        ))}
      </div>

      <div
        className={cn(
          "flex items-center space-x-3 pl-2 transition-opacity duration-200",
          !isExpanded && "pointer-events-none opacity-0"
        )}
      >
        <a
          href={DOCS_URL}
          target="_blank"
          rel="noreferrer"
          onClick={(e) => e.stopPropagation()}
          className="text-xs sm:text-sm font-extrabold transition-all px-4 py-2 rounded-full cursor-pointer whitespace-nowrap text-slate-300 hover:text-white hover:bg-slate-800/60"
        >
          Docs
        </a>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onConnect?.();
          }}
          className="text-xs font-extrabold bg-[#2553E8] hover:bg-[#1E45C9] text-white px-5 py-2.5 rounded-full transition-all shadow-md cursor-pointer shrink-0 whitespace-nowrap flex items-center"
        >
          <Wallet className="w-4 h-4 mr-2" />
          <span>{wallet?.connected ? `${wallet.address?.slice(0, 6)}...${wallet.address?.slice(-4)}` : "Connect Wallet"}</span>
        </button>
      </div>

      <div
        className={cn(
          "absolute inset-0 flex items-center justify-center pointer-events-none transition-all duration-200",
          isExpanded ? "opacity-0 scale-75 -rotate-45" : "opacity-100 scale-100 rotate-0"
        )}
      >
        <List className="h-5 w-5 text-white" />
      </div>
    </nav>
  );
}
