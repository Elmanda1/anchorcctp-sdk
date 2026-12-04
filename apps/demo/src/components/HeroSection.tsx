import React, { useRef } from 'react';
import { ArrowRight, Terminal } from '@phosphor-icons/react';

interface HeroSectionProps {
  onExploreDemo: () => void;
  onExploreDocs: () => void;
}

const ORBIT_CHAINS = [
  { src: '/logos/ethereum.svg', label: 'Ethereum', angle: 30 },
  { src: '/logos/arbitrum.svg', label: 'Arbitrum', angle: 90 },
  { src: '/logos/base.svg', label: 'Base', angle: 150 },
  { src: '/logos/solana.svg', label: 'Solana', angle: 210 },
  { src: '/logos/polygon.svg', label: 'Polygon', angle: 270 },
  { src: '/logos/avalanche.svg', label: 'Avalanche', angle: 330 },
];

const ORBIT_RADIUS = 47;

const polar = (deg: number) => {
  const rad = (deg * Math.PI) / 180;
  return { left: `${50 + ORBIT_RADIUS * Math.sin(rad)}%`, top: `${50 - ORBIT_RADIUS * Math.cos(rad)}%` };
};

export const HeroSection: React.FC<HeroSectionProps> = ({
  onExploreDemo,
  onExploreDocs,
}) => {
  const imgRef = useRef<HTMLImageElement>(null);

  const onMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const img = imgRef.current;
    if (!img) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const nx = (e.clientX - rect.left) / rect.width - 0.5;
    const ny = (e.clientY - rect.top) / rect.height - 0.5;
    img.style.transform = `perspective(1000px) rotateX(${(-ny * 14).toFixed(2)}deg) rotateY(${(nx * 18).toFixed(2)}deg)`;
  };

  const onLeave = () => {
    if (imgRef.current) {
      imgRef.current.style.transform = 'perspective(1000px) rotateX(0deg) rotateY(0deg)';
    }
  };

  return (
    <section className="relative pt-8 pb-16 overflow-hidden border-b border-slate-800/80 w-full">
      <div className="w-full max-w-[1700px] mx-auto px-6 sm:px-10 lg:px-16">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
          <div className="lg:col-span-7 space-y-6 text-left">
            <h1 className="text-4xl sm:text-6xl lg:text-7xl font-black text-white tracking-tight leading-[1.08]">
              Cross-Chain USDC <br />
              <span className="text-transparent bg-clip-text bg-gradient-to-r from-[#3E6BFF] via-[#60A5FA] to-[#06B6D4]">
                Settlement
              </span> <br />
              for Stellar Anchors.
            </h1>

            <p className="text-slate-300 text-base sm:text-lg max-w-2xl leading-relaxed font-medium">
              AnchorCCTP settles 1:1 USDC deposits from <strong className="text-white">26+ Circle CCTP domains</strong> directly on Stellar. Verified via Circle Iris attestation, executed on Soroban, with automatic 6-to-7 decimal Stroop conversion.
            </p>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-4 pt-2">
              <button
                type="button"
                onClick={onExploreDemo}
                className="px-7 py-4 rounded-full font-extrabold text-sm bg-[#2553E8] hover:bg-[#1E45C9] active:scale-[0.98] transition-all text-white shadow-lg flex items-center justify-center space-x-2 cursor-pointer"
              >
                <span>View catalog & demo</span>
                <ArrowRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={onExploreDocs}
                className="px-7 py-4 rounded-full font-extrabold text-sm bg-slate-900/80 hover:bg-slate-800 active:scale-[0.98] transition-all text-white border border-slate-700/60 flex items-center justify-center space-x-2 cursor-pointer"
              >
                <Terminal className="w-4 h-4 text-slate-400" />
                <span>SDK Documentation</span>
              </button>
            </div>
          </div>

          {/* Right Column: pointer-tilted logo wrapped in an attestation ring */}
          <div
            className="lg:col-span-5 flex justify-center items-center relative overflow-visible"
            style={{ perspective: 1000 }}
          >
            <div
              role="img"
              aria-label="AnchorCCTP logo: anchor fused with the Stellar orbit mark, ringed by source-chain logos"
              tabIndex={0}
              onMouseMove={onMove}
              onMouseLeave={onLeave}
              onFocus={onLeave}
              className="group relative shrink-0 w-[420px] h-[420px] sm:w-[540px] sm:h-[540px] lg:w-[650px] lg:h-[650px] outline-none focus-visible:ring-2 focus-visible:ring-[#3E6BFF] focus-visible:ring-offset-4 focus-visible:ring-offset-[#070C18] rounded-full"
            >
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-[18%] rounded-full bg-[radial-gradient(circle,rgba(62,107,255,0.55)_0%,rgba(6,182,212,0.18)_45%,transparent_72%)] blur-3xl opacity-35 scale-90 transition-all duration-500 group-hover:opacity-100 group-hover:scale-100 group-focus-visible:opacity-100 group-focus-visible:scale-100"
              />

              <span
                aria-hidden="true"
                className="orbit-ring pointer-events-none absolute -inset-[4%] rounded-full border border-dashed border-[#3E6BFF]/45 opacity-0 scale-92 transition-all duration-500 group-hover:opacity-100 group-hover:scale-100 group-focus-visible:opacity-100 group-focus-visible:scale-100"
              />

              <img
                ref={imgRef}
                src="/assets/img/final.svg"
                alt=""
                width={650}
                height={650}
                fetchPriority="high"
                decoding="sync"
                style={{ transformStyle: 'preserve-3d' }}
                className="relative z-10 w-full h-full object-contain drop-shadow-[0_20px_50px_rgba(62,107,255,0.2)] transition-[transform,filter] duration-300 ease-out group-hover:drop-shadow-[0_28px_80px_rgba(62,107,255,0.45)] group-focus-visible:drop-shadow-[0_28px_80px_rgba(62,107,255,0.45)] motion-reduce:transition-none"
              />

              <span aria-hidden="true" className="absolute inset-0 z-20">
                {ORBIT_CHAINS.map(({ src, label, angle }, idx) => (
                  <span
                    key={label}
                    style={{ ...polar(angle), transitionDelay: `${idx * 45}ms` }}
                    className="absolute -translate-x-1/2 -translate-y-1/2 flex items-center justify-center w-10 h-10 sm:w-11 sm:h-11 rounded-xl bg-white/95 ring-1 ring-white/25 shadow-[0_10px_28px_-12px_rgba(0,0,0,0.9)] opacity-0 scale-50 transition-all duration-300 group-hover:opacity-100 group-hover:scale-100 group-hover:ring-2 group-hover:ring-[#3E6BFF]/70 group-focus-visible:opacity-100 group-focus-visible:scale-100 group-focus-visible:ring-2 group-focus-visible:ring-[#3E6BFF]/70 motion-reduce:transition-none"
                  >
                    <img
                      src={src}
                      alt=""
                      width={26}
                      height={26}
                      draggable={false}
                      loading="lazy"
                      decoding="async"
                      className="w-6 h-6 sm:w-[26px] sm:h-[26px] object-contain select-none"
                    />
                  </span>
                ))}
              </span>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
