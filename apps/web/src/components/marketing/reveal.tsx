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
  useEffect(() => {
    const element = ref.current;
    if (reduced || !element) return;
    let animation: { cancel: () => void } | undefined;
    const stop = inView(
      element,
      () => {
        animation = animate(
          element,
          { transform: ['translateY(14px)', 'translateY(0px)'] },
          { duration: 0.5, delay },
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
