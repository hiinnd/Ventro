'use client';
import { useEffect, useState } from 'react';
import { Button } from '@ventro/ui';
import { useLocale } from '../locale-provider';
import { text } from '../../lib/marketing/site';

type Passport = {
  slug: string;
  name: string;
  learningHours: number;
  certificates: {
    id: string;
    eventTitle: string;
    verificationId: string;
    issuedAt: string | null;
  }[];
  completedEvents: { title: string; completedAt: string }[];
  settings: Record<string, boolean>;
};
export function PassportPanel() {
  const { locale } = useLocale();
  const t = (en: string, ar: string) => text(locale, en, ar);
  const [passport, setPassport] = useState<Passport | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const load = () =>
    fetch('/api/certificates/certificates/me/passport')
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then(setPassport)
      .catch(() =>
        setError(t('Unable to load your Event Passport.', 'تعذر تحميل جواز الفعاليات.')),
      );
  useEffect(() => {
    void load();
  }, []);
  async function save() {
    if (!passport) return;
    setSaving(true);
    setError('');
    try {
      const response = await fetch('/api/certificates/certificates/me/passport', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'X-Ventro-CSRF': '1' },
        body: JSON.stringify(passport.settings),
      });

      if (!response.ok)
        return setError(t('Unable to save visibility.', 'تعذر حفظ إعدادات الخصوصية.'));
      setPassport(await response.json());
    } catch {
      setError(t('Unable to save visibility.', 'تعذر حفظ إعدادات الخصوصية.'));
    } finally {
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
          {passport.completedEvents.length} {t('completed events', 'فعاليات مكتملة')}
        </p>
      </div>
      <div className="dash-panel">
        <h3>{t('Privacy controls', 'إعدادات الخصوصية')}</h3>
        {Object.keys(passport.settings).map((key) => (
          <label className="block mt-3" key={key}>
            <input
              type="checkbox"
              checked={passport.settings[key]}
              onChange={(event) =>
                setPassport({
                  ...passport,
                  settings: { ...passport.settings, [key]: event.target.checked },
                })
              }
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
              </li>
            ))}
          </ul>
        ) : (
          <p>{t('No verified certificates yet.', 'لا توجد شهادات موثقة بعد.')}</p>
        )}
      </div>
    </section>
  );
}
