'use client';

import dynamic from 'next/dynamic';
import { useEffect, useRef, useState } from 'react';
import type { Locale } from '@ventro/types';
import { text } from '../../lib/marketing/site';

const Explorer = dynamic(() =>
  import('./product-explorer').then((module) => module.ProductExplorer),
);

/** Reserve the scene's space; load the secondary interactive tour near the viewport. */
export function DeferredExplorer({ locale }: { locale: Locale }) {
  const target = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const element = target.current;
    if (!element) return;
    if (!('IntersectionObserver' in window)) {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: '350px' },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return (
    <div ref={target} className="c-deferred-explorer">
      {visible ? (
        <Explorer locale={locale} />
      ) : (
        <section className="m-section">
          <div className="m-container">
            <span className="c-eyebrow">
              {text(locale, 'THE TOOLS BEHIND THE MOMENT', 'الأدوات وراء كل لحظة')}
            </span>
            <h2>{text(locale, 'Beautifully connected.', 'ترابط بتصميم جميل.')}</h2>
            <p>
              {text(
                locale,
                'Explore the organizer dashboard, event builder, registration, ticketing, live polls, certificates, and Event Passport.',
                'استكشف لوحة المنظّم، ومنشئ الفعاليات، والتسجيل، والتذاكر، والاستطلاعات، والشهادات، وجواز الفعاليات.',
              )}
            </p>
          </div>
        </section>
      )}
    </div>
  );
}
