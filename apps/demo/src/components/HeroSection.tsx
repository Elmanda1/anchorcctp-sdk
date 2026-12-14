import React from 'react';
import { ArrowRightIcon, BookOpenIcon } from '@phosphor-icons/react';

interface HeroSectionProps {
  onExploreDemo: () => void;
  onExploreDocs: () => void;
}

interface ChainLogo {
  src: string;
  alt: string;
  title: string;
}

const CHAIN_LOGOS: ChainLogo[] = [
  { src: '/logos/ethereum.svg', alt: 'Ethereum', title: 'Ethereum (Domain 0)' },
  { src: '/logos/avalanche.svg', alt: 'Avalanche', title: 'Avalanche (Domain 1)' },
  { src: '/logos/optimism.svg', alt: 'OP Mainnet', title: 'OP Mainnet (Domain 2)' },
  { src: '/logos/arbitrum.svg', alt: 'Arbitrum', title: 'Arbitrum (Domain 3)' },
  { src: '/logos/solana.svg', alt: 'Solana', title: 'Solana (Domain 5)' },
  { src: '/logos/base.svg', alt: 'Base', title: 'Base (Domain 6)' },
  { src: '/logos/polygon.svg', alt: 'Polygon', title: 'Polygon (Domain 7)' },
  { src: '/logos/usdc.svg', alt: 'USDC', title: 'Stellar USDC (Domain 27)' },
];

export const HeroSection: React.FC<HeroSectionProps> = ({
  onExploreDemo,
  onExploreDocs,
}) => {
  return (
    <section className="relative flex min-h-[72vh] w-full flex-col justify-between overflow-hidden pt-10 pb-8 lg:min-h-[78vh] lg:pt-14">
      <div className="mx-auto flex w-full max-w-[1700px] flex-1 items-center px-6 sm:px-10 lg:px-16">
        <div className="grid w-full gap-10 lg:grid-cols-12 lg:items-center">
          <div className="relative lg:col-span-7">
            <h1 className="relative z-10 text-4xl sm:text-5xl lg:text-7xl font-black text-white tracking-[-0.045em] leading-[0.95]">
              Cross-chain USDC
              <br />
              <span className="relative inline-block">
                <span className="bg-[linear-gradient(90deg,#8FB0FF_0%,#DCE8FF_100%)] bg-clip-text text-transparent">
                  settlement
                </span>
                <span
                  aria-hidden="true"
                  className="absolute -bottom-1 left-0 h-[3px] w-full rounded-full bg-[linear-gradient(90deg,#3E6BFF,#60A5FA)]"
                />
              </span>
              <br />
              for Stellar anchors.
            </h1>
          </div>

          <div className="border-t border-white/10 pt-6 lg:col-span-4 lg:col-start-9 lg:border-l lg:border-t-0 lg:pl-8 lg:pt-0">
            <p className="font-mono text-xs font-bold uppercase tracking-[0.24em] text-[#6B93FF]">
              Circle CCTP · Stellar
            </p>
            <p className="mt-4 text-base sm:text-lg font-medium leading-relaxed text-slate-300">
              AnchorCCTP settles 1:1 USDC deposits from{' '}
              <strong className="text-white">26+ Circle CCTP domains</strong> directly
              on Stellar. Iris-attested, Soroban-executed, with exact 6-to-7 decimal
              conversion.
            </p>
            <div className="mt-6 flex flex-col gap-3">
              <button
                type="button"
                onClick={onExploreDemo}
                className="flex cursor-pointer items-center justify-center gap-2 rounded-full bg-[#2553E8] px-7 py-4 text-sm font-extrabold text-white shadow-lg transition-all hover:bg-[#1E45C9] active:scale-[0.98]"
              >
                <span>View catalog &amp; demo</span>
                <ArrowRightIcon className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={onExploreDocs}
                className="flex cursor-pointer items-center justify-center gap-2 rounded-full border border-slate-700/60 bg-slate-900/80 px-7 py-4 text-sm font-extrabold text-white transition-all hover:bg-slate-800 active:scale-[0.98]"
              >
                <BookOpenIcon className="w-4 h-4 text-slate-400" />
                <span>SDK Documentation</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Full-bleed chain loop: runs edge to edge under the hero. */}
      <div className="w-full pt-10 lg:pt-14">
        <div className="border-t border-slate-800/60 pt-6">
          <div
            className="chain-marquee w-full"
            aria-label="Supported CCTP source and destination networks"
          >
            <div className="chain-marquee-track">
              {[0, 1].map((group) => (
                <div
                  key={group}
                  aria-hidden={group === 1}
                  className="flex items-center gap-8 pr-8 sm:gap-12 sm:pr-12"
                >
                  {CHAIN_LOGOS.map((logo) => (
                    <div
                      key={`${String(group)}-${logo.title}`}
                      className="flex shrink-0 items-center gap-2.5 opacity-70"
                    >
                      <img
                        src={logo.src}
                        alt={logo.alt}
                        width={24}
                        height={24}
                        loading="lazy"
                        decoding="async"
                        className="h-6 w-6 object-contain"
                      />
                      <span className="whitespace-nowrap text-xs font-semibold text-slate-300">
                        {logo.title}
                      </span>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
