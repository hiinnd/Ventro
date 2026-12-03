'use client';
import { domAnimation, LazyMotion, useReducedMotion, useScroll, useTransform } from 'motion/react';
import * as m from 'motion/react-m';
export { Reveal } from './reveal';

export function HeroAtmosphere() {
  const reduced = useReducedMotion();
  const { scrollY } = useScroll();
  const drift = useTransform(scrollY, [0, 700], [0, 42]);
  return (
    <LazyMotion features={domAnimation} strict>
      <div aria-hidden className="m-atmosphere">
        <m.div
          className="m-orbit m-orbit-one"
          style={{ y: reduced ? 0 : drift }}
          animate={reduced ? { rotate: 0 } : { rotate: [0, 10, 0] }}
          transition={{ duration: 3, ease: 'easeInOut' }}
        />
        <m.div
          className="m-orbit m-orbit-two"
          animate={reduced ? { y: 0 } : { y: [0, -12, 0] }}
          transition={{ duration: 4, ease: 'easeInOut' }}
        />
        <div className="m-hero-grid" />
      </div>
    </LazyMotion>
  );
}
