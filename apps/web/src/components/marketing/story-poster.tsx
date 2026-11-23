import type { Locale } from '@ventro/types';
import { text } from '../../lib/marketing/site';

/** A semantic server-rendered poster keeps the story readable before its runtime loads. */
export function StoryPoster({ locale }: { locale: Locale }) {
  const t = (en: string, ar: string) => text(locale, en, ar);
  const steps = [
    t('Create event', 'إنشاء الفعالية'),
    t('Registration', 'التسجيل'),
    t('Digital ticket', 'التذكرة الرقمية'),
    t('Check-in', 'تسجيل الدخول'),
    t('Live engagement', 'التفاعل المباشر'),
    t('Certificates', 'الشهادات'),
    t('Event Passport', 'جواز الفعاليات'),
  ];
  return (
    <section
      className="c-story c-story-poster"
      aria-label={t('The event journey', 'رحلة الفعالية')}
    >
      <div className="c-story-sticky">
        <div className="m-container c-story-layout">
          <div className="c-story-copy">
            <span className="c-eyebrow">
              {t('ONE JOURNEY. EVERY POSSIBILITY.', 'رحلة واحدة. وكل الإمكانات.')}
            </span>
            <h2>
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
            <ol className="c-story-steps">
              {steps.map((step, index) => (
                <li key={step}>
                  <span className="c-poster-step">
                    <span className="c-step-marker" aria-hidden="true">
                      {String(index + 1).padStart(2, '0')}
                    </span>
                    {step}
                  </span>
                </li>
              ))}
            </ol>
          </div>
          <div className="c-story-visual">
            <div className="c-story-caption">
              {t('A space for your next big idea.', 'مساحة لفكرتك الكبيرة القادمة.')}
            </div>
            <div className="c-product-scene c-poster-card">
              <span className="c-eyebrow">VENTRO</span>
              <h3>{t('Make room for possibility.', 'افتح مساحة للإمكانات.')}</h3>
              <div className="c-poster-line" />
              <div className="c-poster-line" />
              <div className="c-poster-line" />
              <p>{t('Explore the complete event experience.', 'استكشف تجربة الفعالية بأكملها.')}</p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
