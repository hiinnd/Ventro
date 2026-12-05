'use client';

import { useEffect, useRef, type PointerEvent, type ReactNode } from 'react';

export function HeroStage({ children }: { children: ReactNode }) {
  const stage = useRef<HTMLDivElement>(null);
  const frame = useRef<number | null>(null);
  const pointerMotion = useRef<MediaQueryList | null>(null);

  const target = useRef({ x: 0, y: 0 });
  const current = useRef({ x: 0, y: 0 });

  function animate() {
    const element = stage.current;

    if (!element) {
      frame.current = null;
      return;
    }

    const speed = 0.12;

    current.current.x += (target.current.x - current.current.x) * speed;

    current.current.y += (target.current.y - current.current.y) * speed;

    const settled =
      Math.abs(target.current.x - current.current.x) < 0.01 &&
      Math.abs(target.current.y - current.current.y) < 0.01;

    if (settled) {
      current.current = { ...target.current };
    }

    element.style.setProperty('--pointer-x', `${current.current.x}deg`);

    element.style.setProperty('--pointer-y', `${current.current.y}deg`);

    frame.current = settled ? null : requestAnimationFrame(animate);
  }

  function startAnimation() {
    if (frame.current === null) {
      frame.current = requestAnimationFrame(animate);
    }
  }

  function resetImmediately() {
    if (frame.current !== null) {
      cancelAnimationFrame(frame.current);
    }

    frame.current = null;
    target.current = { x: 0, y: 0 };
    current.current = { x: 0, y: 0 };

    stage.current?.style.setProperty('--pointer-x', '0deg');
    stage.current?.style.setProperty('--pointer-y', '0deg');
  }

  useEffect(() => {
    const media = window.matchMedia(
      '(prefers-reduced-motion: no-preference) and (min-width: 1100px) and (hover: hover) and (pointer: fine)',
    );

    pointerMotion.current = media;

    const element = stage.current;

    function updateMotionPreference() {
      element?.setAttribute('data-interactive', 'true');

      element?.setAttribute('data-pointer-motion', String(media.matches));

      if (!media.matches) {
        resetImmediately();
      }
    }

    updateMotionPreference();

    media.addEventListener('change', updateMotionPreference);
    const pauseWhenHidden = () => {
      if (document.hidden) resetImmediately();
    };
    document.addEventListener('visibilitychange', pauseWhenHidden);
    window.addEventListener('blur', resetImmediately);

    return () => {
      media.removeEventListener('change', updateMotionPreference);
      document.removeEventListener('visibilitychange', pauseWhenHidden);
      window.removeEventListener('blur', resetImmediately);

      resetImmediately();
      pointerMotion.current = null;
      element?.removeAttribute('data-interactive');
      element?.removeAttribute('data-pointer-motion');
    };
  }, []);

  function point(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerType !== 'mouse' || !pointerMotion.current?.matches) {
      return;
    }

    const bounds = event.currentTarget.getBoundingClientRect();

    if (!bounds.width || !bounds.height) return;

    const x = Math.max(-0.5, Math.min(0.5, (event.clientX - bounds.left) / bounds.width - 0.5));

    const y = Math.max(-0.5, Math.min(0.5, (event.clientY - bounds.top) / bounds.height - 0.5));

    target.current = {
      x: x * 9,
      y: y * -7,
    };

    startAnimation();
  }

  function reset() {
    target.current = { x: 0, y: 0 };

    if (pointerMotion.current?.matches) {
      startAnimation();
    } else {
      resetImmediately();
    }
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
