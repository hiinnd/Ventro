'use client';

import { useRef, type PointerEvent, type ReactNode } from 'react';
import { motion, useMotionValue, useSpring, useReducedMotion } from 'motion/react';

export function GalleryImageFrame({ children }: { children: ReactNode }) {
  const reduced = useReducedMotion();
  const x = useMotionValue(0);
  const y = useMotionValue(0);
  const scale = useMotionValue(1);
  const spring = { stiffness: 110, damping: 24, mass: 0.8 };
  const moveX = useSpring(x, spring);
  const moveY = useSpring(y, spring);
  const zoom = useSpring(scale, spring);
  const boundsRef = useRef<HTMLDivElement>(null);

  function move(event: PointerEvent<HTMLDivElement>) {
    if (
      reduced ||
      event.pointerType !== 'mouse' ||
      !window.matchMedia(
        '(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference)',
      ).matches
    )
      return;
    const bounds = boundsRef.current?.getBoundingClientRect();
    if (!bounds?.width || !bounds.height) return;
    x.set(((event.clientX - bounds.left) / bounds.width - 0.5) * 12);
    y.set(((event.clientY - bounds.top) / bounds.height - 0.5) * 12);
    scale.set(1.06);
  }

  function reset() {
    x.set(0);
    y.set(0);
    scale.set(1);
  }

  return (
    <div
      ref={boundsRef}
      className="c-gallery-image"
      onPointerMove={move}
      onPointerLeave={reset}
      onPointerCancel={reset}
    >
      <motion.div
        style={{
          position: 'absolute',
          inset: 0,
          x: reduced ? 0 : moveX,
          y: reduced ? 0 : moveY,
          scale: reduced ? 1 : zoom,
        }}
      >
        {children}
      </motion.div>
      <span className="c-gallery-overlay" style={{ pointerEvents: 'none' }} />
    </div>
  );
}
