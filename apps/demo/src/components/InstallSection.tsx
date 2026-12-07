import React, { useRef } from 'react';
import { motion, type Variants } from 'framer-motion';
import LaserFlow from './ui/LaserFlow';
import { AnimatedTerminal } from './ui/AnimatedTerminal';
import { DOCS_URL } from '../config/links';
import {
  ArrowUpRight,
  BookOpen,
  BracketsCurly,
  GithubLogo,
  TerminalWindow,
} from '@phosphor-icons/react';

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

const links = [
  {
    label: 'Core on npm',
    href: 'https://www.npmjs.com/package/@anchor-cctp/core-sdk',
    icon: BracketsCurly,
  },
  {
    label: 'CLI on npm',
    href: 'https://www.npmjs.com/package/@anchor-cctp/cli',
    icon: TerminalWindow,
  },
  {
    label: 'GitHub',
    href: 'https://github.com/Elmanda1/anchorcctp-sdk',
    icon: GithubLogo,
  },
  {
    label: 'Docs',
    href: DOCS_URL,
    icon: BookOpen,
  },
];

export const InstallSection: React.FC = () => {
  const terminalRef = useRef<HTMLDivElement | null>(null);

  return (
    <section id="install" className="relative isolate overflow-hidden py-20 lg:py-24 w-full">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-0 mix-blend-screen [mask-image:linear-gradient(to_bottom,transparent_0%,black_14%,black_86%,transparent_100%)]"
      >
        <LaserFlow
          surfaceRef={terminalRef as React.RefObject<HTMLElement | null>}
          beamPosition={0.5}
          color="#3847ff"
          intensity={1.8}
          flare={1.5}
          spread={1.5}
          spill={1}
          fog={0.2}
          dust={1.6}
          className="h-full w-full"
        />
      </div>

      <div className="relative z-10 mx-auto w-full max-w-[1200px] px-6 sm:px-10 lg:px-16">
        <motion.div
          variants={revealParent}
          initial="hidden"
          whileInView="show"
          viewport={{ once: true, margin: '-80px' }}
          className="grid gap-6 lg:grid-cols-12 lg:items-end"
        >
          <div className="lg:col-span-7 text-on-bg">
            <motion.p
              variants={revealItem}
              className="font-mono text-xs font-bold uppercase tracking-[0.3em] text-[#6B93FF]"
            >
              Get the SDK
            </motion.p>
            <motion.h2
              variants={revealItem}
              className="mt-4 text-4xl sm:text-5xl font-black tracking-tighter text-white leading-[1.02]"
            >
              Install once.
              <br />
              Verify everything.
            </motion.h2>
          </div>
          <motion.p
            variants={revealItem}
            className="lg:col-span-5 text-sm sm:text-base font-medium leading-relaxed text-slate-300 max-w-md text-on-bg"
          >
            The core SDK and CLI are public on npm. Install both, then check an
            inbound burn before you mint.
          </motion.p>
        </motion.div>

        <div className="mx-auto mt-10 w-full max-w-[880px]">
          <AnimatedTerminal ref={terminalRef} />
        </div>

        <div className="mt-8 flex flex-wrap items-center justify-center gap-2.5">
          {links.map(({ label, href, icon: Icon }) => (
            <a
              key={label}
              href={href}
              target={href.startsWith('http') ? '_blank' : undefined}
              rel={href.startsWith('http') ? 'noreferrer' : undefined}
              className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-[#070C18]/70 px-4 py-2.5 text-xs font-bold text-slate-300 backdrop-blur-md transition-colors hover:border-[#3E6BFF]/40 hover:text-white"
            >
              <Icon className="h-3.5 w-3.5 text-[#60A5FA]" weight="bold" />
              {label}
              {href.startsWith('http') && <ArrowUpRight className="h-3 w-3" weight="bold" />}
            </a>
          ))}
        </div>
      </div>
    </section>
  );
};
