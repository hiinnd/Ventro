'use client';

import { useState } from 'react';
import { Badge, Input } from '@ventro/ui/core';
import { BrandLogo } from '@ventro/ui/brand-logo';
import { Button } from '@ventro/ui/button';
import type { Locale } from '@ventro/types';
import { text } from '../../lib/marketing/site';
import { QrArtwork } from './qr-artwork';

export const journey = [
  [
    'Create event',
    'إنشاء الفعالية',
    'A space for your next big idea.',
    'مساحة لفكرتك الكبيرة القادمة.',
  ],
  ['Registration', 'التسجيل', 'Make the first hello effortless.', 'اجعل الترحيب الأول أكثر سهولة.'],
  [
    'Digital ticket',
    'التذكرة الرقمية',
    'The whole experience. In your hands.',
    'التجربة بأكملها. بين يديك.',
  ],
  ['Check-in', 'تسجيل الدخول', 'A warm welcome starts here.', 'من هنا يبدأ الترحيب.'],
  [
    'Live engagement',
    'التفاعل المباشر',
    'Turn an audience into a conversation.',
    'حوّل الجمهور إلى حوار.',
  ],
  ['Certificates', 'الشهادات', 'Give every achievement its moment.', 'امنح كل إنجاز لحظته.'],
  [
    'Event Passport',
    'جواز الفعاليات',
    'An ending becomes a new beginning.',
    'نهاية تصبح بداية جديدة.',
  ],
] as const;

export function ProductScene({ step, locale }: { step: number; locale: Locale }) {
  const t = (en: string, ar: string) => text(locale, en, ar);
  const [scanned, setScanned] = useState(false);
  const [choice, setChoice] = useState<string | null>(null);
  return (
    <div className={'c-product-scene c-scene-' + step}>
      <div className="c-window-bar">
        <BrandLogo decorative className="h-5 w-auto" />
        <span>{t('Product demonstration', 'عرض توضيحي للمنتج')}</span>
        <span className="c-window-decoration" aria-hidden="true">
          •••
        </span>
      </div>
      <div className="c-scene-content" key={step}>
        {step === 0 && (
          <>
            <Badge variant="accent">{t('Draft event', 'مسودة فعالية')}</Badge>
            <h3>{t('Make room for possibility.', 'افتح مساحة للإمكانات.')}</h3>
            <label>
              {t('Event title', 'عنوان الفعالية')}
              <Input readOnly value={t('The Next Gathering', 'اللقاء القادم')} />
            </label>
            <div className="c-demo-columns">
              <label>
                {t('Location', 'المكان')}
                <Input readOnly value={t('Amman, Jordan', 'عمّان، الأردن')} />
              </label>
              <label>
                {t('Visibility', 'الظهور')}
                <Input readOnly value={t('Public event', 'فعالية عامة')} />
              </label>
            </div>
            <div className="c-demo-agenda">
              <span aria-hidden="true">+</span>
              <div>
                <strong>{t('Your speakers. Your story.', 'متحدثوك. وقصتك.')}</strong>
                <p>{t('An agenda that brings it all together.', 'برنامج يجمع كل التفاصيل.')}</p>
              </div>
            </div>
          </>
        )}
        {step === 1 && (
          <>
            <Badge variant="accent">{t('Registration form preview', 'معاينة نموذج التسجيل')}</Badge>
            <h3>{t('You belong here.', 'مكانك هنا.')}</h3>
            <label>
              {t('Full name', 'الاسم الكامل')}
              <Input readOnly placeholder={t('Your name', 'اسمك')} />
            </label>
            <label>
              {t('Email address', 'البريد الإلكتروني')}
              <Input readOnly placeholder="name@example.com" dir="ltr" />
            </label>
            <div className="c-demo-choice">
              <span aria-hidden="true">✓</span>
              {t('Guest or verified VENTRO account', 'كضيف أو بحساب VENTRO موثّق')}
            </div>
            <p>
              {t(
                'A clear first step, with the details that matter.',
                'خطوة أولى واضحة، وتفاصيل تستحق الاهتمام.',
              )}
            </p>
          </>
        )}
        {step === 2 && (
          <>
            <div className="c-ticket-demo">
              <div>
                <span className="c-demo-label">
                  {t('DIGITAL EVENT PASS', 'بطاقة فعالية رقمية')}
                </span>
                <h3>{t('The Next Gathering', 'اللقاء القادم')}</h3>
                <p>{t('Your next moment is waiting.', 'لحظتك القادمة بانتظارك.')}</p>
              </div>
              <div className="c-ticket-perforation" />
              <div className="c-ticket-code">
                <QrArtwork />
                <div>
                  <strong>
                    {t('One ticket. A world of possibility.', 'تذكرة واحدة. وعالم من الإمكانات.')}
                  </strong>
                  <small>
                    {t('Sample artwork · Not valid for entry', 'رسم توضيحي · غير صالح للدخول')}
                  </small>
                </div>
              </div>
            </div>
          </>
        )}
        {step === 3 && (
          <>
            <Badge variant={scanned ? 'success' : 'accent'}>
              {scanned
                ? t('Demo scan complete', 'اكتمل المسح التجريبي')
                : t('Check-in preview', 'معاينة تسجيل الدخول')}
            </Badge>
            <h3>
              {scanned
                ? t('A little less waiting.', 'انتظار أقل.')
                : t('Let the moment begin.', 'لتبدأ اللحظة.')}
            </h3>
            <div className={'c-scanner ' + (scanned ? 'is-complete' : '')}>
              <QrArtwork />
              <span className="c-scan-line" aria-hidden="true" />
              {scanned && (
                <span className="c-scan-check" aria-hidden="true">
                  ✓
                </span>
              )}
            </div>
            <Button variant="secondary" onClick={() => setScanned(!scanned)}>
              {scanned
                ? t('Reset demonstration', 'إعادة العرض')
                : t('Try the scan animation', 'جرّب حركة المسح')}
            </Button>
            <p role="status">
              {scanned
                ? t('Preview only. No attendance was recorded.', 'معاينة فقط. لم يُسجّل أي حضور.')
                : t('Opaque credentials. A considered welcome.', 'معرّفات مبهمة. وترحيب مدروس.')}
            </p>
          </>
        )}
        {step === 4 && (
          <>
            <Badge variant="accent">{t('Interactive poll preview', 'معاينة استطلاع تفاعلي')}</Badge>
            <h3>{t('What brings you here?', 'ما الذي يجمعنا هنا؟')}</h3>
            <div className="c-demo-poll">
              {[
                t('Discover something new', 'اكتشاف شيء جديد'),
                t('Meet inspiring people', 'لقاء أشخاص ملهمين'),
                t('Share an idea', 'مشاركة فكرة'),
              ].map((label) => (
                <button
                  type="button"
                  key={label}
                  aria-pressed={choice === label}
                  onClick={() => setChoice(label)}
                >
                  <span
                    className="c-poll-fill"
                    style={{ transform: `scaleX(${choice === label ? 1 : 0})` }}
                  />
                  <span>{label}</span>
                  <span aria-hidden="true">{choice === label ? '✓' : '+'}</span>
                </button>
              ))}
            </div>
            <p role="status">
              {choice
                ? t(
                    'Your demo choice is selected. No live vote was sent.',
                    'تم تحديد اختيارك التجريبي. لم يُرسل تصويت فعلي.',
                  )
                : t(
                    'Choose an answer. This demonstration stays in your browser.',
                    'اختر إجابة. يبقى هذا العرض داخل متصفحك.',
                  )}
            </p>
            <div className="c-demo-question">
              <span aria-hidden="true">?</span>
              {t('A space for every question.', 'مساحة لكل سؤال.')}
            </div>
          </>
        )}
        {step === 5 && (
          <>
            <div className="c-certificate-demo">
              <BrandLogo variant="symbol" decorative className="size-10" />
              <span className="c-demo-label">{t('CERTIFICATE PREVIEW', 'معاينة شهادة')}</span>
              <h3>{t('Something to be proud of.', 'إنجاز يستحق الفخر.')}</h3>
              <div className="c-certificate-rule" />
              <p>{t('Your name. Your achievement.', 'اسمك. وإنجازك.')}</p>
              <strong>{t('The Next Gathering', 'اللقاء القادم')}</strong>
              <div className="c-certificate-seal" aria-hidden="true">
                V
              </div>
              <small>
                {t(
                  'Sample certificate · Not proof of achievement',
                  'شهادة توضيحية · ليست إثبات إنجاز',
                )}
              </small>
            </div>
          </>
        )}
        {step === 6 && (
          <>
            <Badge variant="accent">{t('Event Passport preview', 'معاينة جواز الفعاليات')}</Badge>
            <h3>{t('More than a moment.', 'أكثر من لحظة.')}</h3>
            <div className="c-passport-profile">
              <span aria-hidden="true">V</span>
              <div>
                <strong>{t('Your event journey', 'رحلتك مع الفعاليات')}</strong>
                <p>
                  {t('Private by default. Shared by choice.', 'خاص افتراضيًا. تشاركه باختيارك.')}
                </p>
              </div>
            </div>
            <div className="c-passport-entry">
              <span className="c-history-line" aria-hidden="true" />
              <div>
                <small>{t('SAMPLE EVENT HISTORY', 'سجل فعاليات توضيحي')}</small>
                <strong>{t('The Next Gathering', 'اللقاء القادم')}</strong>
                <span>{t('Attendance · Certificate · Learning', 'حضور · شهادة · تعلّم')}</span>
              </div>
              <span aria-hidden="true">✓</span>
            </div>
            <p>
              {t(
                'Bring your experiences together, one event at a time.',
                'اجمع تجاربك في مكان واحد، فعالية بعد أخرى.',
              )}
            </p>
          </>
        )}
        {step === 7 && (
          <>
            <Badge variant="accent">{t('Organizer dashboard preview', 'معاينة لوحة المنظّم')}</Badge>
            <h3>{t('Every detail, in perspective.', 'كل تفصيل في مكانه.')}</h3>
            <div className="c-dashboard-demo">
              <aside aria-hidden="true">
                <i />
                <i />
                <i />
                <i />
              </aside>
              <div>
                <div className="c-dashboard-summary">
                  {[
                    t('Events', 'الفعاليات'),
                    t('Registrations', 'التسجيلات'),
                    t('Check-in', 'الدخول'),
                  ].map((label) => (
                    <div key={label}>
                      <span>{label}</span>
                      <strong>—</strong>
                    </div>
                  ))}
                </div>
                <div className="c-dashboard-chart" aria-hidden="true">
                  {[28, 42, 35, 67, 53, 82, 73, 93].map((height, i) => (
                    <i style={{ height: height + '%' }} key={i} />
                  ))}
                </div>
                <p>
                  {t(
                    'Illustrative layout. No real metrics or activity.',
                    'واجهة توضيحية. دون إحصاءات أو نشاط فعلي.',
                  )}
                </p>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
