'use client';

import { useReducedMotion } from 'motion/react';
import { animate } from 'motion/mini';
import { inView } from 'motion';
import { useEffect, useRef, type ReactNode } from 'react';

export function Reveal({
  children,
  className,
  delay = 0,
}: {
  children: ReactNode;
  className?: string;
  delay?: number;
}) {
  const reduced = useReducedMotion();
  const ref = useRef<HTMLDivElement>(null);
  const revealed = useRef(false);

  useEffect(() => {
    const element = ref.current;
    if (reduced || !element || revealed.current) return;

    let animation: { cancel: () => void } | undefined;
    const compact = window.matchMedia('(max-width: 767px)').matches;
    const safeDelay = Number.isFinite(delay) ? Math.min(Math.max(delay, 0), 0.35) : 0;

    const stop = inView(
      element,
      () => {
        if (revealed.current) return;
        revealed.current = true;
        animation = animate(
          element,
          {
            transform: [`translateY(${compact ? 10 : 24}px)`, 'translateY(0px)'],
            opacity: [0.65, 1],
          },
          {
            duration: compact ? 0.45 : 0.7,
            delay: compact ? 0 : safeDelay,
            ease: [0.22, 1, 0.36, 1],
          },
        );
      },
      { amount: 0.12 },
    );

    return () => {
      stop();
      animation?.cancel();
    };
  }, [reduced, delay]);

  return (
    <div ref={ref} className={className}>
      {children}
    </div>
  );
}
