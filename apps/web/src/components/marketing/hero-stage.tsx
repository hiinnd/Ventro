'use client';

import { useEffect, useRef, type PointerEvent, type ReactNode } from 'react';

/** The hero's photography and typography stay server-rendered; only tilt hydrates. */
export function HeroStage({ children }: { children: ReactNode }) {
  const stage = useRef<HTMLDivElement>(null);
  const frame = useRef<number | null>(null);
  useEffect(() => {
    stage.current?.setAttribute('data-interactive', 'true');
    return () => {
      if (frame.current !== null) cancelAnimationFrame(frame.current);
    };
  }, []);
  function point(event: PointerEvent<HTMLDivElement>) {
    if (
      event.pointerType !== 'mouse' ||
      !matchMedia('(prefers-reduced-motion: no-preference) and (min-width: 960px)').matches
    )
      return;
    const element = event.currentTarget;
    const bounds = element.getBoundingClientRect();
    const x = (event.clientX - bounds.left) / bounds.width - 0.5;
    const y = (event.clientY - bounds.top) / bounds.height - 0.5;
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      element.style.setProperty('--pointer-x', `${x * 10}deg`);
      element.style.setProperty('--pointer-y', `${y * -8}deg`);
      frame.current = null;
    });
  }
  function reset() {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    stage.current?.style.setProperty('--pointer-x', '0deg');
    stage.current?.style.setProperty('--pointer-y', '0deg');
  }
  return (
    <div
      className="c-hero-stage"
      ref={stage}
      onPointerMove={point}
      onPointerLeave={reset}
      onPointerCancel={reset}
    >
      {children}
    </div>
  );
}
