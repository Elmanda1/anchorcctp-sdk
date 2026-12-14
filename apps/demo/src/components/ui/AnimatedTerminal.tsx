import React, { useEffect, useRef, useState } from 'react';
import { CheckIcon } from '@phosphor-icons/react';

export interface TerminalLine { kind: 'command' | 'check' | 'result'; text: string }

const INSTALL_LINES: TerminalLine[] = [
  { kind: 'command', text: 'npm i @anchor-cctp/core-sdk @anchor-cctp/cli' },
  { kind: 'check', text: '@anchor-cctp/core-sdk 1.0.1 installed' },
  { kind: 'check', text: '@anchor-cctp/cli 1.0.2 installed' },
  { kind: 'command', text: 'npx @anchor-cctp/cli verify --burn-tx 0x9a4f...c812 --domain 6' },
  { kind: 'check', text: 'Iris attestation complete' },
  { kind: 'check', text: 'ECDSA signature verified' },
  { kind: 'check', text: 'Burn hash not replayed' },
  { kind: 'result', text: 'Ready to mint on Stellar (Domain 27)' },
];

interface AnimatedTerminalProps {
  lines?: TerminalLine[];
}

export const AnimatedTerminal = React.forwardRef<HTMLDivElement, AnimatedTerminalProps>(
  function AnimatedTerminal({ lines = INSTALL_LINES }, forwardedRef) {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const [active, setActive] = useState(() => typeof IntersectionObserver === 'undefined');
    const [reduced] = useState(
      () =>
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    );
    const [index, setIndex] = useState(0);
    const [chars, setChars] = useState(0);

    useEffect(() => {
      const el = containerRef.current;
      if (!el || typeof IntersectionObserver === 'undefined') return;
      const observer = new IntersectionObserver(
        ([entry]) => {
          if (!entry) return;
          setActive(entry.isIntersecting);
          if (!entry.isIntersecting) {
            setIndex(0);
            setChars(0);
          }
        },
        { threshold: 0.35 },
      );
      observer.observe(el);
      return () => { observer.disconnect(); };
    }, []);

    useEffect(() => {
      if (!active || reduced) return;
      const line = lines[index];
      if (!line) return;

      if (line.kind === 'command' && chars < line.text.length) {
        const timer = window.setTimeout(() => { setChars((value) => value + 1); }, 22);
        return () => { window.clearTimeout(timer); };
      }

      if (index < lines.length - 1) {
        const timer = window.setTimeout(
          () => {
            setIndex((value) => value + 1);
            setChars(0);
          },
          line.kind === 'command' ? 420 : 360,
        );
        return () => { window.clearTimeout(timer); };
      }

      const timer = window.setTimeout(() => {
        setIndex(0);
        setChars(0);
      }, 2600);
      return () => { window.clearTimeout(timer); };
    }, [active, reduced, index, chars, lines]);

    const lastLine = lines[lines.length - 1];
    const done =
      index >= lines.length - 1 &&
      (lastLine?.kind !== 'command' || chars >= lastLine.text.length);

    const setRootRef = (node: HTMLDivElement | null) => {
      containerRef.current = node;
      if (typeof forwardedRef === 'function') forwardedRef(node);
      else if (forwardedRef) forwardedRef.current = node;
    };

    return (
      <div
        ref={setRootRef}
        data-ribbon-anchor
        className="w-full overflow-hidden rounded-3xl border border-white/10 bg-[#05080F]/95 shadow-[0_30px_80px_-30px_rgba(0,0,0,0.95)]"
      >
        <div className="flex items-center gap-2 border-b border-white/[0.06] px-5 py-3.5">
          <span className="h-2.5 w-2.5 rounded-full bg-slate-700" />
          <span className="h-2.5 w-2.5 rounded-full bg-slate-700" />
          <span className="h-2.5 w-2.5 rounded-full bg-slate-700" />
        </div>

        <div className="flex min-h-[280px] flex-col gap-2 px-5 py-5 font-mono text-[12px] leading-relaxed sm:px-6 sm:text-[13px]">
          {lines.map((line, i) => {
            const isCurrent = i === index;
            if (!reduced && i > index) return null;

            if (line.kind === 'command') {
              const text = reduced || !isCurrent ? line.text : line.text.slice(0, chars);
              return (
                <div key={i} className="flex items-start text-slate-200">
                  <span className="mr-2 shrink-0 text-[#60A5FA]">$</span>
                  <span className="min-w-0 whitespace-pre-wrap break-all">{text}</span>
                  {isCurrent && !reduced && (
                    <span className="ml-1 inline-block h-4 w-1.5 shrink-0 animate-pulse bg-[#60A5FA] motion-reduce:animate-none" />
                  )}
                </div>
              );
            }

            if (line.kind === 'check') {
              return (
                <div
                  key={i}
                  className="terminal-line-in flex items-center gap-2 text-slate-300"
                >
                  <CheckIcon className="h-3.5 w-3.5 shrink-0 text-emerald-400" weight="bold" />
                  <span>{line.text}</span>
                </div>
              );
            }

            return (
              <div
                key={i}
                className="terminal-line-in mt-1 flex items-center gap-2 text-white"
              >
                <span className="text-[#60A5FA]">→</span>
                <span>{line.text}</span>
                {done && (
                  <span className="ml-1 inline-block h-4 w-1.5 animate-pulse bg-[#60A5FA] motion-reduce:animate-none" />
                )}
              </div>
            );
          })}
        </div>
      </div>
    );
  },
);
