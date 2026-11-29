'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@ventro/ui';
import { useLocale } from '../locale-provider';
import { text } from '../../lib/marketing/site';
import { passportSchema, type Passport } from '@ventro/types';
import { dashboardRequest } from '../dashboard/data';

export function PassportPanel() {
  const { locale } = useLocale();
  const t = useCallback((en: string, ar: string) => text(locale, en, ar), [locale]);
  const [passport, setPassport] = useState<Passport | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const dirty = useRef(false);
  const load = useCallback(
    (signal?: AbortSignal) =>
      dashboardRequest('certificates/certificates/me/passport', passportSchema, { signal })
        .then((value) => {
          if (!signal?.aborted) {
            setPassport((current) =>
              current && dirty.current ? { ...value, settings: current.settings } : value,
            );
            setError('');
          }
        })
        .catch(() => {
          if (!signal?.aborted)
            setError(t('Unable to load your Event Passport.', 'تعذر تحميل جواز الفعاليات.'));
        }),
    [t],
  );
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    const refresh = () => {
      if (!busy.current) void load(controller.signal);
    };
    window.addEventListener('ventro:certificate-change', refresh);
    return () => {
      controller.abort();
      window.removeEventListener('ventro:certificate-change', refresh);
    };
  }, [load]);
  async function save() {
    if (!passport || busy.current) return;
    busy.current = true;
    setSaving(true);
    setError('');
    try {
      setPassport(
        await dashboardRequest('certificates/certificates/me/passport', passportSchema, {
          method: 'PATCH',
          body: passport.settings,
        }),
      );
      dirty.current = false;
    } catch {
      setError(t('Unable to save visibility.', 'تعذر حفظ إعدادات الخصوصية.'));
    } finally {
      setSaving(false);
      busy.current = false;
    }
  }
  async function more() {
    if (!passport?.nextCertificateCursor || busy.current) return;
    busy.current = true;
    setSaving(true);
    setError('');
    try {
      const next = await dashboardRequest(
        'certificates/certificates/me/passport?certificateCursor=' + passport.nextCertificateCursor,
        passportSchema,
      );
      setPassport((current) =>
        current
          ? {
              ...next,
              settings: dirty.current ? current.settings : next.settings,
              certificates: [
                ...new Map(
                  [...current.certificates, ...next.certificates].map((item) => [item.id, item]),
                ).values(),
              ],
            }
          : next,
      );
    } catch {
      setError(t('Unable to load more certificates.', 'تعذر تحميل المزيد من الشهادات.'));
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }
  if (!passport)
    return (
      <section className="dash-panel">
        <h2>{t('Event Passport', 'جواز الفعاليات')}</h2>
        <p>{error || t('Loading your verified history…', 'جارٍ تحميل سجلك الموثق…')}</p>
      </section>
    );
  return (
    <section className="grid gap-5">
      <div className="dash-panel">
        <p className="dash-eyebrow">VENTRO / PASSPORT</p>
        <h2>{passport.name}</h2>
        <p>
          {t('Shareable profile:', 'الملف القابل للمشاركة:')}{' '}
          <code>
            /{locale}/passports/{passport.slug}
          </code>
        </p>
        <p>
          {passport.learningHours} {t('verified learning hours', 'ساعات تعلم موثقة')} ·{' '}
          {passport.completedEventsCount} {t('completed events', 'فعاليات مكتملة')}
        </p>
      </div>
      <div className="dash-panel">
        <h3>{t('Privacy controls', 'إعدادات الخصوصية')}</h3>
        {(Object.keys(passport.settings) as Array<keyof Passport['settings']>).map((key) => (
          <label className="block mt-3" key={key}>
            <input
              type="checkbox"
              checked={passport.settings[key]}
              disabled={saving}
              onChange={(event) => {
                dirty.current = true;
                setPassport({
                  ...passport,
                  settings: { ...passport.settings, [key]: event.target.checked },
                });
              }}
            />{' '}
            {locale === 'ar'
              ? (
                  {
                    profileVisible: 'إظهار الملف',
                    eventsVisible: 'إظهار الفعاليات',
                    certificatesVisible: 'إظهار الشهادات',
                    attendanceVisible: 'إظهار الحضور',
                    learningHoursVisible: 'إظهار ساعات التعلم',
                  } as Record<string, string>
                )[key]
              : key.replace(/([A-Z])/g, ' $1')}
          </label>
        ))}
        <Button className="mt-4" disabled={saving} onClick={() => void save()}>
          {t('Save visibility', 'حفظ الخصوصية')}
        </Button>
        {error && <p role="alert">{error}</p>}
      </div>
      <div className="dash-panel">
        <h3>{t('Verified certificates', 'الشهادات الموثقة')}</h3>
        {passport.certificates.length ? (
          <ul>
            {passport.certificates.map((certificate) => (
              <li key={certificate.id}>
                <strong>{certificate.eventTitle}</strong> ·{' '}
                <a href={'/' + locale + '/certificates/verify/' + certificate.verificationId}>
                  {t('Verify', 'تحقق')}
                </a>
                {' · '}
                <a href={'/api/certificates/certificates/' + certificate.id + '/download'}>
                  {t('Download PDF', 'تنزيل PDF')}
                </a>
              </li>
            ))}
          </ul>
        ) : (
          <p>{t('No verified certificates yet.', 'لا توجد شهادات موثقة بعد.')}</p>
        )}
        {passport.nextCertificateCursor && (
          <Button className="mt-4" variant="ghost" disabled={saving} onClick={() => void more()}>
            {t('Load more certificates', 'تحميل المزيد من الشهادات')}
          </Button>
        )}
      </div>
    </section>
  );
}
