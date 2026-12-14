import React, { useEffect, useRef, useState } from 'react';
import { cn } from '../../lib/utils';

interface RevealProps {
  children: React.ReactNode;
  className?: string;
}

/** Section-level scroll reveal that also animates back out on exit. */
export const Reveal: React.FC<RevealProps> = ({ children, className }) => {
  const ref = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(() => typeof IntersectionObserver === 'undefined');
  const [dir, setDir] = useState<'up' | 'down'>('down');

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry) return;
        if (entry.isIntersecting) {
          setDir(entry.boundingClientRect.top < 0 ? 'up' : 'down');
          setShown(true);
          observer.disconnect();
        }
      },
      { threshold: 0, rootMargin: '-4% 0px -4% 0px' },
    );
    observer.observe(el);
    return () => { observer.disconnect(); };
  }, []);

  return (
    <div
      ref={ref}
      data-reveal-dir={dir}
      className={cn('reveal', shown && 'reveal-in', className)}
    >
      {children}
    </div>
  );
};
