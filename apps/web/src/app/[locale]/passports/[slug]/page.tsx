import { notFound } from 'next/navigation';
import { readPublicPassport } from '../../../../lib/certificates/public';
import { text } from '../../../../lib/marketing/site';
export const dynamic = 'force-dynamic';
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string; slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { locale: language, slug } = await params;
  const locale = language === 'ar' ? 'ar' : 'en';
  const t = (en: string, ar: string) => text(locale, en, ar);
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(await searchParams)) {
    if (Array.isArray(value)) notFound();
    if (value !== undefined) query.set(key, value);
  }
  const result = await readPublicPassport(slug, query);
  if (result.status === 404) notFound();
  if (!('data' in result) || !result.data) throw new Error('Passport temporarily unavailable');
  const passport = result.data;
  const next = (key: string, value: string) => {
    const params = new URLSearchParams(query);
    params.set(key, value);
    return '/' + locale + '/passports/' + slug + '?' + params.toString();
  };
  return (
    <main className="container py-16">
      <p className="dash-eyebrow">VENTRO / EVENT PASSPORT</p>
      <h1>{passport.name}</h1>
      {passport.learningHours !== null && (
        <p>
          {passport.learningHours} {t('verified learning hours', 'ساعات تعلم موثقة')}
        </p>
      )}
      {passport.certificates.length > 0 && (
        <section>
          <h2>{t('Verified certificates', 'الشهادات الموثقة')}</h2>
          <ul>
            {passport.certificates.map((certificate) => (
              <li key={certificate.id}>
                {certificate.eventTitle}
                {' · '}
                <a href={'/' + locale + '/certificates/verify/' + certificate.verificationId}>
                  {t('Verify', 'تحقق')}
                </a>
              </li>
            ))}
          </ul>
          {passport.nextCertificateCursor && (
            <a href={next('certificateCursor', passport.nextCertificateCursor)}>
              {t('More certificates', 'المزيد من الشهادات')}
            </a>
          )}
        </section>
      )}
      {passport.completedEvents.length > 0 && (
        <section>
          <h2>{t('Completed events', 'الفعاليات المكتملة')}</h2>
          <ul>
            {passport.completedEvents.map((event, index) => (
              <li key={index}>{event.title}</li>
            ))}
          </ul>
        </section>
      )}
      {passport.attendance.length > 0 && (
        <section>
          <h2>{t('Verified attendance', 'الحضور الموثق')}</h2>
          <ul>
            {passport.attendance.map((event, index) => (
              <li key={index}>{event.title}</li>
            ))}
          </ul>
        </section>
      )}
      {passport.nextAttendanceCursor && (
        <a href={next('attendanceCursor', passport.nextAttendanceCursor)}>
          {t('More events', 'المزيد من الفعاليات')}
        </a>
      )}
    </main>
  );
}
