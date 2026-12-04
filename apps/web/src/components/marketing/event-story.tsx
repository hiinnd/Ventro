'use client';

import { useEffect, useRef, useState } from 'react';
import { motion, useMotionValueEvent, useReducedMotion, useScroll } from 'motion/react';
import type { Locale } from '@ventro/types';
import { text } from '../../lib/marketing/site';
import { journey, ProductScene } from './product-scene';

export function EventStory({ locale }: { locale: Locale }) {
  const t = (en: string, ar: string) => text(locale, en, ar);
  const target = useRef<HTMLElement>(null);
  const [active, setActive] = useState(0);
  const stepCount = journey.length;
  const [pinned, setPinned] = useState(false);
  const reduced = useReducedMotion();
  useEffect(() => {
    const query = matchMedia(
      '(min-width: 1100px) and (min-height: 700px) and (prefers-reduced-motion: no-preference)',
    );
    const update = () => setPinned(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  const { scrollYProgress } = useScroll({ target, offset: ['start start', 'end end'] });
  useMotionValueEvent(scrollYProgress, 'change', (progress) => {
    if (pinned && !reduced)
      setActive(Math.min(stepCount - 1, Math.max(0, Math.floor(progress * stepCount))));
  });
  function select(index: number) {
    setActive(index);
    if (pinned && target.current) {
      const bounds = target.current.getBoundingClientRect();
      const travel = Math.max(0, bounds.height - innerHeight);
      window.scrollTo({
        top: window.scrollY + bounds.top + ((index + 0.5) / stepCount) * travel,
        behavior: reduced ? 'auto' : 'smooth',
      });
    }
  }
  return (
    <section className="c-story" ref={target} aria-labelledby="story-title">
      <div className="c-story-sticky">
        <div className="m-container c-story-layout">
          <div className="c-story-copy">
            <span className="c-eyebrow">
              {t('ONE JOURNEY. EVERY POSSIBILITY.', 'رحلة واحدة. وكل الإمكانات.')}
            </span>
            <h2 id="story-title">
              {t('A moment.', 'لحظة.')}
              <br />
              <em>{t('In motion.', 'تترك أثرًا.')}</em>
            </h2>
            <p>
              {t(
                'From the first spark to the story you take home. Follow the whole experience.',
                'من شرارة الفكرة إلى القصة التي تبقى معك. اكتشف التجربة بأكملها.',
              )}
            </p>
            <span className="c-demo-disclaimer">
              {t(
                'Interactive demonstration · No live event data',
                'عرض تفاعلي توضيحي · دون بيانات فعلية',
              )}
            </span>
            <ol
              className="c-story-steps"
              aria-label={t('Event journey steps', 'خطوات رحلة الفعالية')}
            >
              {journey.map((step, index) => (
                <li key={step[0]}>
                  <button
                    type="button"
                    className="ui-focus"
                    aria-current={active === index ? 'step' : undefined}
                    aria-controls="journey-scene"
                    onClick={() => select(index)}
                  >
                    <span className="c-step-marker" aria-hidden="true">
                      {active > index ? '✓' : String(index + 1).padStart(2, '0')}
                    </span>
                    <span>{step[locale === 'ar' ? 1 : 0]}</span>
                    <i aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ol>
          </div>
          <div className="c-story-visual">
            <div className="c-story-halo" aria-hidden="true" />
            <div className="c-story-caption">
              <span>{journey[active]![locale === 'ar' ? 3 : 2]}</span>
              <span key={active} className="c-story-counter" aria-label={t('Step', 'خطوة')}>
                {new Intl.NumberFormat(locale).format(active + 1)} /{' '}
                {new Intl.NumberFormat(locale).format(stepCount)}
              </span>
            </div>
            <div id="journey-scene" className="c-story-scene" data-step={active}>
              <motion.div
                key={active}
                initial={reduced ? false : { opacity: 0.55, y: 12, scale: 0.985 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                transition={{ duration: reduced ? 0 : 0.42, ease: [0.22, 1, 0.36, 1] }}
              >
                <ProductScene step={active} locale={locale} />
              </motion.div>
            </div>
            <div className="c-story-progress" aria-hidden="true">
              <span style={{ transform: `scaleX(${(active + 1) / stepCount})` }} />
            </div>
            <p className="c-story-hint">
              {pinned
                ? t(
                    'Scroll to follow the story, or choose a step.',
                    'مرّر لمتابعة القصة، أو اختر خطوة.',
                  )
                : t('Choose any step to explore the experience.', 'اختر أي خطوة لاستكشاف التجربة.')}
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
