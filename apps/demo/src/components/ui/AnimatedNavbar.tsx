"use client";

import * as React from "react";
import { WalletIcon } from "@phosphor-icons/react";
import { cn } from "../../lib/utils";
import type { WalletState } from "../../wallet/freighter";
import { DOCS_URL } from "../../config/links";
import PillNav from "../PillNav/PillNav";

interface AnimatedNavProps {
  wallet?: WalletState;
  onConnect?: () => void;
  activeSection?: string;
  setActiveSection?: (s: string) => void;
  onNavigate?: (page: 'home' | 'privacy' | 'terms' | 'support') => void;
}

const navItems = [
  { label: "Home", href: "#hero" },
  { label: "How to use", href: "#catalog" },
  { label: "Send to Base", href: "#send" },
  { label: "Relay", href: "#relay" },
  { label: "How It Works", href: "#features" },
  { label: "Install", href: "#install" },
  { label: "FAQ", href: "#faq" },
  { label: "Docs", href: DOCS_URL },
];

/**
 * React Bits PillNav, wired to the section scroll-spy and wallet. The capsule
 * slides away before the footer curtain reaches it.
 */
export function AnimatedNavbar({
  wallet,
  onConnect,
  activeSection = 'hero',
  setActiveSection,
  onNavigate,
}: AnimatedNavProps) {
  const [hidden, setHidden] = React.useState(false);
  const [wideNav, setWideNav] = React.useState(
    () => typeof window !== "undefined" && window.matchMedia("(min-width: 1320px)").matches,
  );

  React.useEffect(() => {
    const query = window.matchMedia("(min-width: 1320px)");
    const onChange = () => { setWideNav(query.matches); };
    query.addEventListener("change", onChange);
    return () => { query.removeEventListener("change", onChange); };
  }, []);

  React.useEffect(() => {
    const hiddenRef = { current: false };
    const onScroll = () => {
      const reveal = document.querySelector<HTMLElement>('[data-footer-reveal]');
      const top = reveal
        ? reveal.getBoundingClientRect().top
        : document.body.offsetHeight - window.scrollY - window.innerHeight;
      const threshold = hiddenRef.current
        ? window.innerHeight * 0.9
        : window.innerHeight * 0.72;
      const next = top < threshold;
      if (next !== hiddenRef.current) {
        hiddenRef.current = next;
        setHidden(next);
      }
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
    return () => { window.removeEventListener("scroll", onScroll); };
  }, []);

  const NavAnchor = React.useCallback(
    function NavAnchor({
      href,
      onClick,
      children,
      ...rest
    }: React.AnchorHTMLAttributes<HTMLAnchorElement>) {
      return (
        <a
          href={href}
          onClick={(event) => {
            if (href?.startsWith('#')) {
              event.preventDefault();
              const id = href.slice(1);
              if (id === 'hero') onNavigate?.('home');
              setActiveSection?.(id);
            }
            onClick?.(event);
          }}
          {...rest}
        >
          {children}
        </a>
      );
    },
    [onNavigate, setActiveSection],
  );

  const handleItemClick = React.useCallback(
    (item: { href?: string }, _index: number, event: React.MouseEvent) => {
      if (item.href) return;
      event.preventDefault();
      onConnect?.();
    },
    [onConnect],
  );

  const walletLabel =
    wallet?.connected && wallet.address
      ? `${wallet.address.slice(0, 4)}…${wallet.address.slice(-4)}`
      : "Connect Wallet";

  const items = [
    ...navItems,
    ...(wideNav
      ? []
      : [
          {
            label: walletLabel,
            icon: <WalletIcon weight="bold" />,
            ariaLabel: wallet?.connected ? 'Wallet connected' : 'Connect wallet',
          },
        ]),
  ];

  return (
    <header
      className={cn(
        "fixed inset-x-0 top-0 z-50 flex justify-center px-3 pt-6 sm:px-5 sm:pt-8 transition-[translate,opacity] duration-500 ease-out",
        hidden && "pointer-events-none -translate-y-[160%] opacity-0",
      )}
    >
      <div className="flex w-full max-w-[1320px] items-center justify-center gap-3.5">
        <div className="flex min-w-0 max-w-full justify-center">
          <PillNav
            logo="/assets/img/final.svg"
            logoAlt="AnchorCCTP"
            logoHref="#hero"
            items={items}
            activeHref={`#${activeSection}`}
            size="lg"
            surface="solid"
            itemStyle="pill"
            hoverEffect="none"
            indicator="dot"
            linkComponent={NavAnchor}
            onItemClick={handleItemClick}
            ariaLabel="Primary navigation"
            className="site-pill-nav"
            barColor="rgba(8, 13, 23, 0.88)"
            textColor="#F8FAFC"
            highlightColor="#FFFFFF"
            highlightTextColor="#070C18"
            style={{
              '--pn-tile': 'linear-gradient(180deg, rgba(31, 43, 72, 0.95) 0%, rgba(12, 19, 35, 0.98) 100%)',
              '--pn-tile-rim':
                'inset 0 0 0 1px rgba(255,255,255,0.08), inset 0 1px 0 rgba(255,255,255,0.10), 0 4px 10px -4px rgba(0,0,0,0.7)',
              '--pn-dot': '#60A5FA',
              '--pn-ring': 'rgba(96,165,250,0.55)',
            }}
          />
        </div>
        {wideNav && (
          <div className="rounded-full border border-white/10 bg-[rgba(8,13,23,0.92)] p-1 shadow-[0_18px_40px_-24px_rgba(0,0,0,0.9)] backdrop-blur-sm">
            <button
              type="button"
              onClick={onConnect}
              aria-label={wallet?.connected ? 'Wallet connected' : 'Connect wallet'}
              style={{
                background: 'linear-gradient(180deg, rgba(31, 43, 72, 0.95) 0%, rgba(12, 19, 35, 0.98) 100%)',
                boxShadow:
                  'inset 0 0 0 1px rgba(255,255,255,0.08), inset 0 1px 0 rgba(255,255,255,0.10), 0 4px 10px -4px rgba(0,0,0,0.7)',
              }}
              className="flex cursor-pointer items-center gap-2.5 rounded-full px-5 py-2.5 text-sm font-semibold text-[#F8FAFC] transition-all hover:brightness-110 active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#60A5FA]"
            >
              <WalletIcon weight="bold" className="h-4 w-4 text-[#60A5FA]" />
              <span>{walletLabel}</span>
            </button>
          </div>
        )}
      </div>
    </header>
  );
}
