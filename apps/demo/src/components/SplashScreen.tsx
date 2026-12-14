import React, { useEffect, useRef } from 'react';

interface SplashScreenProps {
  onDone: () => void;
}

/**
 * Full-screen initial splash curtain: draws the AnchorCCTP emblem strokes in,
 * fills them with the brand gradients, then lifts the curtain cleanly.
 */
export const SplashScreen: React.FC<SplashScreenProps> = ({ onDone }) => {
  const onDoneRef = useRef(onDone);
  useEffect(() => {
    onDoneRef.current = onDone;
  }, [onDone]);

  useEffect(() => {
    const timer = window.setTimeout(() => { onDoneRef.current(); }, 1700);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onDoneRef.current();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  return (
    <div
      role="status"
      aria-label="Loading AnchorCCTP"
      className="splash-curtain fixed inset-0 z-[100] flex flex-col items-center justify-center overflow-hidden bg-[#050811]/92 select-none"
    >
      <span
        aria-hidden="true"
        className="pointer-events-none absolute h-[560px] w-[560px] rounded-full bg-[radial-gradient(circle,rgba(62,107,255,0.22)_0%,rgba(6,182,212,0.08)_45%,transparent_72%)]"
      />

      <div className="relative z-10 flex flex-col items-center gap-5">
        <img
          src="/assets/img/final.svg"
          alt=""
          aria-hidden="true"
          className="splash-logo h-56 w-auto sm:h-64 md:h-72 object-contain drop-shadow-[0_0_48px_rgba(62,107,255,0.35)]"
        />
        <span className="splash-wordmark font-mono text-sm sm:text-base font-bold uppercase tracking-[0.4em] text-slate-100">
          AnchorCCTP
        </span>
        <div className="mt-1 flex w-56 flex-col items-center gap-2">
          <div className="h-[2px] w-full overflow-hidden rounded-full bg-white/10">
            <span className="splash-progress block h-full w-full origin-left rounded-full bg-[linear-gradient(90deg,#3E6BFF,#60A5FA,#06B6D4)]" />
          </div>
          <span className="font-mono text-[9px] uppercase tracking-[0.3em] text-slate-500">
            CCTP · Stellar 27
          </span>
        </div>
      </div>

      <button
        type="button"
        onClick={onDone}
        className="absolute bottom-8 right-8 cursor-pointer rounded-full border border-white/10 bg-white/[0.04] px-4 py-2 font-mono text-[10px] uppercase tracking-[0.2em] text-slate-400 backdrop-blur-md transition-colors hover:border-white/20 hover:text-white"
      >
        Skip
      </button>
    </div>
  );
};
