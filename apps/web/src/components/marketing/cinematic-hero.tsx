import Image from 'next/image';
import Link from 'next/link';
import { Button } from '@ventro/ui/button';
import { BrandLogo } from '@ventro/ui/brand-logo';
import type { Locale } from '@ventro/types';
import { text } from '../../lib/marketing/site';
import { QrArtwork } from './qr-artwork';
import { HeroStage } from './hero-stage';

export function CinematicHero({ locale }: { locale: Locale }) {
  const t = (en: string, ar: string) => text(locale, en, ar);
  return (
    <section className="m-hero c-hero" aria-labelledby="cinematic-title">
      <div className="c-hero-light" aria-hidden="true" />
      <div className="m-container c-hero-grid">
        <div className="c-hero-copy">
          <span className="c-eyebrow c-enter">
            {t('MADE FOR THE MOMENTS THAT MOVE US', 'للحظات التي تُلهمنا')}
          </span>
          <h1 id="cinematic-title" className="c-brand-title c-enter" lang="en" dir="ltr">
            VENTRO<span aria-hidden="true">✳</span>
          </h1>
          <p className="c-hero-tagline">
            <span className="c-text-mask">
              <span>{t('Every Event.', 'كل فعالية.')}</span>
            </span>
            <span className="c-text-mask">
              <span>{t('Beyond the Moment.', 'أبعد من اللحظة.')}</span>
            </span>
          </p>
          <p className="c-hero-description c-enter">
            {t(
              'Bring people together. Make something that stays with them. One connected home for the whole event journey.',
              'اجمع الناس. واصنع تجربة تبقى معهم. مساحة واحدة مترابطة لرحلة الفعالية بأكملها.',
            )}
          </p>
          <div className="m-actions c-hero-actions c-enter">
            <Button asChild size="lg">
              <Link href={'/' + locale + '/dashboard'}>
                {t('Create Your Event', 'أنشئ فعاليتك')}
              </Link>
            </Button>
            <Button asChild size="lg" variant="outline">
              <Link href={'/' + locale + '/events'}>{t('Explore Events', 'استكشف الفعاليات')}</Link>
            </Button>
          </div>
          <a className="c-story-link ui-focus c-enter" href="#event-journey">
            <span className="c-scroll-cue" aria-hidden="true" />
            {t('Discover the journey', 'اكتشف الرحلة')}
          </a>
        </div>
        <HeroStage>
          <div className="c-visual-orbit" aria-hidden="true" />
          <div className="m-hero-photo c-hero-photo">
            <Image
              src="/media/gathering.webp"
              alt={t(
                'Confetti and light above a shared event moment',
                'أضواء وقصاصات احتفال فوق لحظة مشتركة في فعالية',
              )}
              fill
              sizes="(max-width: 760px) 92vw, 48vw"
              quality={75}
              loading="eager"
              fetchPriority="high"
            />
            <div className="c-photo-heading">
              <span>{t('BE THERE.', 'كن هناك.')}</span>
              <span>{t('FEEL EVERYTHING.', 'عش كل التفاصيل.')}</span>
            </div>
            <span className="c-photo-credit">
              {t('Illustrative event photography', 'صورة فعالية توضيحية')}
            </span>
          </div>
          <div className="c-floating-ticket">
            <div className="c-floating-ticket-top">
              <BrandLogo decorative className="h-5 w-auto" />
              <span>{t('EVENT PASS', 'بطاقة فعالية')}</span>
            </div>
            <h2>{t('Your next great moment.', 'لحظتك الرائعة القادمة.')}</h2>
            <p>{t('Amman. And beyond.', 'عمّان. وما بعدها.')}</p>
            <div className="c-ticket-perforation" />
            <div className="c-floating-ticket-bottom">
              <QrArtwork />
              <div>
                <strong>{t('A little anticipation.', 'قليل من الترقّب.')}</strong>
                <small>
                  {t('Sample pass · Not valid for entry', 'بطاقة توضيحية · غير صالحة للدخول')}
                </small>
              </div>
            </div>
          </div>
          <div className="c-floating-certificate" aria-hidden="true">
            <BrandLogo variant="symbol" decorative className="size-7" />
            <span>{t('A MOMENT, REMEMBERED', 'لحظة تبقى في الذاكرة')}</span>
            <strong>{t('Certificate preview', 'معاينة شهادة')}</strong>
            <small>{t('Illustrative concept', 'تصوّر توضيحي')}</small>
          </div>
          <div className="c-floating-analytics" aria-hidden="true">
            <span>{t('SAMPLE OVERVIEW', 'نظرة عامة توضيحية')}</span>
            <strong>{t('A gathering in motion', 'لقاء ينبض بالحياة')}</strong>
            <div className="c-floating-chart">
              {[34, 52, 43, 72, 58, 86, 68, 96].map((height, index) => (
                <i key={index} style={{ height: `${height}%` }} />
              ))}
            </div>
          </div>
          <div className="c-qr-sculpture" aria-hidden="true">
            <div>
              <QrArtwork />
            </div>
            <div />
            <div />
          </div>
          <div className="c-stage-caption">
            <span>{t('THE NEXT GATHERING STARTS WITH YOU', 'اللقاء القادم يبدأ معك')}</span>
            <span aria-hidden="true">✳</span>
          </div>
        </HeroStage>
      </div>
      <div className="m-container c-hero-footer">
        <span>
          {t('ROOTED IN JORDAN. CONNECTING POSSIBILITIES.', 'من الأردن. لنصل الإمكانات ببعضها.')}
        </span>
        <span>
          {t('Arabic & English', 'العربية والإنجليزية')}
          <i aria-hidden="true" />
          {t('From first idea to lasting impact', 'من الفكرة الأولى إلى الأثر الباقي')}
        </span>
      </div>
    </section>
  );
}
