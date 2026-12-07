import React, { useRef } from 'react';
import { motion, useScroll, useSpring, type Variants } from 'framer-motion';
import {
  ArrowRight,
  Check,
} from '@phosphor-icons/react';
import {
  DomainsOrbitIcon,
  IrisProofIcon,
  DecimalScaleIcon,
  SorobanNodeIcon,
  ReplayGuardIcon,
  SepStandardIcon,
} from './ui/WorkflowIcons';

const revealParent: Variants = {
  hidden: {},
  show: { transition: { staggerChildren: 0.08 } },
};

const revealItem: Variants = {
  hidden: { opacity: 0, y: 26, filter: 'blur(8px)' },
  show: {
    opacity: 1,
    y: 0,
    filter: 'blur(0px)',
    transition: { duration: 0.65, ease: 'easeOut' },
  },
};

export const WorkflowSection: React.FC = () => {
  const mapRef = useRef<HTMLDivElement>(null);
  const { scrollYProgress } = useScroll({
    target: mapRef,
    offset: ["start center", "end center"],
  });
  const pathLength = useSpring(scrollYProgress, { stiffness: 100, damping: 30, restDelta: 0.001 });

  const steps = [
    {
      step: '01',
      title: 'Select & Burn',
      description: 'Call depositForBurn on source chain with destination domain set to Stellar (Domain 27).',
      badge: 'Step 1: Source Burn',
    },
    {
      step: '02',
      title: 'Iris Attestation',
      description: 'Poll Circle Iris API for cryptographic signature proof.',
      badge: 'Step 2: Proof',
    },
    {
      step: '03',
      title: 'Soroban Forwarder',
      description: 'Submit proof to Soroban forwarder. 6-to-7 Stroop conversion runs automatically.',
      badge: 'Step 3: Execute',
    },
    {
      step: '04',
      title: 'Stellar Settlement',
      description: 'Native Stellar USDC arrives directly into recipient wallet balance.',
      badge: 'Step 4: Settled',
    },
  ];

  const features = [
    {
      icon: <DomainsOrbitIcon className="w-11 h-11 text-[#3E6BFF]" />,
      title: '26+ Circle CCTP Domains',
      description:
        'Full support for Ethereum, Arbitrum, Optimism, Solana, Polygon, Base, Avalanche, and all active CCTP chains.',
      terminal: [
        { kind: 'command', text: 'npx @anchor-cctp/cli verify --burn-tx 0x9a4f...c812 --domain 6' },
      ],
    },
    {
      icon: <IrisProofIcon className="w-11 h-11 text-[#3E6BFF]" />,
      title: 'Cryptographic Proof Verification',
      description:
        'Circle Iris API integration with exponential backoff and ECDSA signature checks prior to contract execution.',
      terminal: [{ kind: 'check', text: 'Iris attestation verified' }],
    },
    {
      icon: <DecimalScaleIcon className="w-11 h-11 text-[#3E6BFF]" />,
      title: 'Lossless Decimal Scaling (6 to 7 Stroops)',
      description:
        'Integer math preserves exact value between 6-decimal EVM/SVM tokens and 7-decimal Stellar Stroops.',
      terminal: [{ kind: 'check', text: '6→7 decimal conversion exact' }],
    },
    {
      icon: <SorobanNodeIcon className="w-11 h-11 text-[#3E6BFF]" />,
      title: 'Soroban Forwarder Contract',
      description:
        'Delegated minting contract with automated trustline creation and a strict 2 XLM reserve ceiling.',
      terminal: [{ kind: 'result', text: 'Ready to mint on Stellar (Domain 27)' }],
    },
    {
      icon: <ReplayGuardIcon className="w-11 h-11 text-[#3E6BFF]" />,
      title: 'Replay Guard & Idempotency',
      description:
        'Prevents double-crediting by tracking processed burn hashes in an append-only transaction store.',
      terminal: [{ kind: 'check', text: 'Burn hash not replayed' }],
    },
    {
      icon: <SepStandardIcon className="w-11 h-11 text-[#3E6BFF]" />,
      title: 'SEP-CCTP Ecosystem Standards',
      description:
        'Stellar ecosystem standard extending stellar.toml with verified forwarder addresses and dust collector rules.',
      terminal: [{ kind: 'check', text: 'CCTP v2 frame decoded (376 bytes)' }],
    },
  ];

  return (
    <section id="features" className="py-16 relative w-full [content-visibility:auto] [contain-intrinsic-size:auto_1800px]">
      <div className="w-full max-w-[1700px] mx-auto px-6 sm:px-10 lg:px-16 space-y-16">
        <div className="space-y-8">
          <motion.div
            variants={revealParent}
            initial="hidden"
            whileInView="show"
            viewport={{ once: true, margin: '-80px' }}
            className="space-y-2 text-left text-on-bg"
          >
            <motion.h2
              variants={revealItem}
              className="text-3xl font-black text-white tracking-tight sm:text-4xl"
            >
              CCTP Ingestion Lifecycle
            </motion.h2>
            <motion.p
              variants={revealItem}
              className="text-slate-300 max-w-xl text-sm font-medium"
            >
              From source transaction burn to final USDC settlement on Soroban Stellar.
            </motion.p>
          </motion.div>

          {/* Curved path linking the steps */}
          <div ref={mapRef} className="relative max-w-6xl mx-auto py-16 mt-16 md:mt-24">
            <svg className="absolute left-0 top-0 w-full h-full hidden md:block pointer-events-none z-0" viewBox="0 0 1000 800" preserveAspectRatio="none">
              <path
                d="M 500 0 C 800 150, 800 350, 500 400 C 200 450, 200 650, 500 800"
                fill="none"
                stroke="rgba(62, 107, 255, 0.15)"
                strokeWidth="4"
                strokeDasharray="8 8"
              />
              <motion.path
                d="M 500 0 C 800 150, 800 350, 500 400 C 200 450, 200 650, 500 800"
                fill="none"
                stroke="#3E6BFF"
                strokeWidth="4"
                strokeLinecap="round"
                style={{ pathLength }}
              />
            </svg>

            <div className="space-y-32 relative z-10 px-4 md:px-0">
              {steps.map((item, idx) => {
                const isLeft = idx % 2 === 0;
                const flexAlign = isLeft ? 'md:items-start md:pl-24 lg:pl-32' : 'md:items-end md:pr-24 lg:pr-32';
                
                return (
                  <motion.div
                    key={idx}
                    initial={{ opacity: 0, y: 40, filter: 'blur(8px)' }}
                    whileInView={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
                    viewport={{ once: true, margin: "-100px" }}
                    transition={{ type: "spring", stiffness: 80, damping: 20, delay: 0.1 }}
                    className={`flex flex-col w-full relative ${flexAlign}`}
                  >
                    <div className="relative max-w-lg w-full group cursor-default">
                      <div className="absolute -left-10 md:-left-20 -top-16 md:-top-24 text-[120px] md:text-[160px] font-black text-white/20 group-hover:text-white/30 transition-colors duration-700 select-none z-0 tracking-tighter">
                        {item.step}
                      </div>

                      <div className="relative z-10 pl-6 border-l-2 border-[#3E6BFF]/30 group-hover:border-[#3E6BFF] transition-colors duration-500 space-y-4 text-on-bg">
                        <div className="inline-block relative">
                          <span className="text-xs font-black uppercase tracking-widest text-white bg-[#3E6BFF]/20 px-3 py-1 rounded-sm">
                            {item.badge}
                          </span>
                        </div>
                        <h3 className="text-3xl sm:text-4xl font-extrabold text-white leading-tight">
                          {item.title}
                        </h3>
                        <p className="text-lg text-slate-400 leading-relaxed font-medium">
                          {item.description}
                        </p>
                      </div>

                      <div className={`absolute top-4 w-3 h-3 rounded-full bg-[#3E6BFF] shadow-[0_0_20px_#3E6BFF] hidden md:block transition-all duration-500 group-hover:scale-150 ${isLeft ? '-left-[4.5px]' : '-left-[4.5px]'}`} />
                    </div>
                  </motion.div>
                );
              })}
            </div>
          </div>
        </div>

        <div className="pt-32 pb-24 border-t border-slate-800/50 mt-12">
          <div className="flex flex-col lg:flex-row gap-16 lg:gap-24 relative">
            
            <div className="lg:w-5/12 relative">
              <div className="sticky top-40 space-y-6 text-on-bg">
                <motion.h2
                  initial={{ opacity: 0, y: 28, filter: 'blur(10px)' }}
                  whileInView={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
                  viewport={{ once: true, margin: '-80px' }}
                  transition={{ duration: 0.75, ease: 'easeOut' }}
                  className="text-4xl md:text-6xl lg:text-7xl font-black text-white tracking-tighter leading-[1.1]"
                >
                  Cross-Chain <br className="hidden lg:block"/> Core <br className="hidden lg:block"/> Engine
                </motion.h2>
                <motion.p
                  initial={{ opacity: 0, y: 22, filter: 'blur(8px)' }}
                  whileInView={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
                  viewport={{ once: true, margin: '-80px' }}
                  transition={{ duration: 0.7, ease: 'easeOut', delay: 0.12 }}
                  className="text-slate-400 text-base md:text-lg font-medium leading-relaxed max-w-sm"
                >
                  Deterministic security guarantees and developer primitives for liquidity movement across Stellar.
                </motion.p>
                <div className="hidden lg:block pt-8">
                  <div className="w-20 h-1 bg-[#3E6BFF] rounded-full" />
                </div>
              </div>
            </div>

            <div className="lg:w-7/12 flex flex-col">
              {features.map((feat, idx) => (
                <motion.div
                  key={idx}
                  initial="inactive"
                  whileInView="active"
                  viewport={{ margin: "-35% 0px -35% 0px", amount: "some" }}
                  variants={{
                    inactive: { opacity: 0.4, scale: 0.98 },
                    active: { opacity: 1, scale: 1 }
                  }}
                  transition={{ duration: 0.5, ease: "easeOut" }}
                  data-ribbon-anchor
                  className="relative flex flex-col md:flex-row md:items-start gap-6 md:gap-10 py-10 md:py-16 border-b border-slate-800/60 hover:border-[#3E6BFF]/40 transition-colors duration-500 first:border-t"
                >
                  <motion.div
                    variants={{
                      inactive: { color: "#475569" }, // slate-600
                      active: { color: "#3E6BFF" }
                    }}
                    className="relative shrink-0 mt-1 transition-colors duration-500"
                  >
                    <motion.div 
                      variants={{ inactive: { opacity: 0 }, active: { opacity: 0.4 } }}
                      className="absolute inset-0 bg-[#3E6BFF] blur-2xl transition-opacity duration-500" 
                    />
                    {React.cloneElement(feat.icon as React.ReactElement, { className: "w-10 h-10 md:w-12 md:h-12 relative z-10" })}
                  </motion.div>

                  <div className="space-y-4 flex-grow max-w-full overflow-hidden">
                    <motion.h3
                      variants={{ inactive: { x: 0, color: "#e2e8f0" }, active: { x: 8, color: "#ffffff" } }}
                      className="text-2xl md:text-3xl font-extrabold tracking-tight text-on-bg transition-all duration-500"
                    >
                      {feat.title}
                    </motion.h3>
                    <motion.p
                      variants={{ inactive: { color: "#94a3b8" }, active: { color: "#cbd5e1" } }}
                      className="text-sm md:text-base font-medium leading-relaxed max-w-xl text-on-bg transition-colors duration-500"
                    >
                      {feat.description}
                    </motion.p>

                    <div className="flex w-full max-w-[560px] flex-col gap-1.5 rounded-xl border border-white/10 bg-[#05080F]/90 px-3.5 py-2.5 font-mono text-[10.5px] leading-relaxed">
                      {feat.terminal.map((line, i) => (
                        <div key={i} className="flex items-start gap-2">
                          {line.kind === 'command' ? (
                            <>
                              <span className="shrink-0 text-[#60A5FA]">$</span>
                              <span className="min-w-0 break-all text-slate-200">{line.text}</span>
                            </>
                          ) : line.kind === 'check' ? (
                            <>
                              <Check className="mt-0.5 h-3 w-3 shrink-0 text-emerald-400" weight="bold" />
                              <span className="text-slate-300">{line.text}</span>
                            </>
                          ) : (
                            <>
                              <span className="shrink-0 text-[#60A5FA]">→</span>
                              <span className="text-white">{line.text}</span>
                            </>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                  
                  <motion.div
                    variants={{ inactive: { opacity: 0, x: -16 }, active: { opacity: 1, x: 0 } }}
                    className="hidden md:flex shrink-0 transition-all duration-500 mt-2"
                  >
                    <ArrowRight className="w-8 h-8 text-[#3E6BFF]" />
                  </motion.div>
                </motion.div>
              ))}
            </div>
            
          </div>
        </div>
      </div>
    </section>
  );
};
