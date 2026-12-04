import { getImageProps } from 'next/image';
import Link from 'next/link';
import type { Locale } from '@ventro/types';
import { text } from '../../lib/marketing/site';
import { Reveal } from './reveal';
import { GalleryImageFrame } from './gallery-image-frame';

function GalleryImage({ image, alt, index }: { image: string; alt: string; index: number }) {
  // Calculate optimized sources on the server: the below-fold reuse must not
  // overwrite the hero's eager entry in the client-side LCP tracker.
  const { props } = getImageProps({
    src: '/media/' + image,
    alt,
    fill: true,
    sizes: index < 2 ? '(max-width: 760px) 92vw, 48vw' : '(max-width: 760px) 92vw, 31vw',
    quality: 75,
  });
  return (
    <GalleryImageFrame>
      <img {...props} data-nimg="fill" style={{ ...props.style, color: 'inherit' }} />
    </GalleryImageFrame>
  );
}

export function ImmersiveGallery({ locale }: { locale: Locale }) {
  const t = (en: string, ar: string) => text(locale, en, ar);
  const categories = [
    [
      'Technology conferences',
      'مؤتمرات التكنولوجيا',
      'Ideas that move us forward.',
      'أفكار تدفعنا إلى الأمام.',
      'conference.webp',
    ],
    [
      'University workshops',
      'ورش الجامعات',
      'The beginning of something bigger.',
      'بداية لشيء أكبر.',
      'workshop.webp',
    ],
    [
      'Business networking',
      'لقاءات الأعمال',
      'Great things start with a hello.',
      'الأشياء الرائعة تبدأ بلقاء.',
      'networking.webp',
    ],
    [
      'Training sessions',
      'الجلسات التدريبية',
      'Take the next step. Together.',
      'نخطو الخطوة التالية. معًا.',
      'venue.webp',
    ],
    [
      'Creative events',
      'الفعاليات الإبداعية',
      'Make space for the unexpected.',
      'مساحة لما لم تتوقعه.',
      'gathering.webp',
    ],
  ];
  return (
    <section className="c-gallery m-section" aria-labelledby="gallery-title">
      <div className="m-container">
        <div className="c-gallery-heading">
          <div>
            <span className="c-eyebrow">
              {t('DIFFERENT PEOPLE. SHARED POSSIBILITIES.', 'أشخاص مختلفون. وإمكانات مشتركة.')}
            </span>
            <h2 id="gallery-title">
              {t('Find your kind', 'اعثر على لقاء')}
              <br />
              <em>{t('of together.', 'يشبهك.')}</em>
            </h2>
          </div>
          <p>
            {t(
              'Big stages. Small conversations. New perspectives. Every gathering has a story worth making.',
              'منصات كبيرة. وأحاديث قريبة. وآفاق جديدة. لكل لقاء قصة تستحق أن تُصنع.',
            )}
          </p>
        </div>
        <div className="c-gallery-grid">
          {categories.map(([en, ar, description, arabicDescription, image], index) => (
            <Reveal
              key={en}
              className={'c-gallery-reveal c-gallery-item-' + index}
              delay={index * 0.035}
            >
              <Link href={'/' + locale + '/events'} className="c-gallery-card ui-focus">
                <GalleryImage image={image!} alt={t(en!, ar!)} index={index} />
                <div className="c-gallery-card-copy">
                  <span>{t(description!, arabicDescription!)}</span>
                  <h3>{t(en!, ar!)}</h3>
                  <span className="c-gallery-cta">
                    {t('Explore events', 'استكشف الفعاليات')}
                    <span aria-hidden="true">✳</span>
                  </span>
                </div>
              </Link>
            </Reveal>
          ))}
        </div>
        <p className="c-gallery-note">
          {t(
            'Illustrative licensed photography. Explore events to see current published listings.',
            'صور مرخّصة توضيحية. استكشف الفعاليات للاطلاع على الفعاليات المنشورة حاليًا.',
          )}
        </p>
      </div>
    </section>
  );
}
