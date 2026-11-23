'use client';

import dynamic from 'next/dynamic';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Locale } from '@ventro/types';

const Story = dynamic(() => import('./event-story').then((module) => module.EventStory));

export function DeferredStory({ locale, children }: { locale: Locale; children: ReactNode }) {
  const target = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const element = target.current;
    if (!element) return;
    if (!('IntersectionObserver' in window)) {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        setVisible(true);
        observer.disconnect();
      }
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return (
    <div id="event-journey" ref={target}>
      {visible ? <Story locale={locale} /> : children}
    </div>
  );
}
