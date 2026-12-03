'use client';

import { useEffect, useRef, type PointerEvent, type ReactNode } from 'react';

/** The hero's photography and typography stay server-rendered; only tilt hydrates. */
export function HeroStage({ children }: { children: ReactNode }) {
  const stage = useRef<HTMLDivElement>(null);
  const frame = useRef<number | null>(null);
  const pointerMotion = useRef<MediaQueryList | null>(null);
  useEffect(() => {
    pointerMotion.current = matchMedia(
      '(prefers-reduced-motion: no-preference) and (min-width: 960px)',
    );
    stage.current?.setAttribute('data-interactive', 'true');
    return () => {
      if (frame.current !== null) cancelAnimationFrame(frame.current);
    };
  }, []);
  function point(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerType !== 'mouse' || !pointerMotion.current?.matches) return;
    const element = event.currentTarget;
    const { clientX, clientY } = event;
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      // Read layout only once for the latest pointer event in this frame.
      const bounds = element.getBoundingClientRect();
      const x = (clientX - bounds.left) / bounds.width - 0.5;
      const y = (clientY - bounds.top) / bounds.height - 0.5;
      element.style.setProperty('--pointer-x', `${x * 10}deg`);
      element.style.setProperty('--pointer-y', `${y * -8}deg`);
      frame.current = null;
    });
  }
  function reset() {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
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
