'use client';
import { useEffect, useRef, useState } from 'react';
import { certificateListSchema } from '@ventro/types';
import { Button } from '@ventro/ui';
import { useLocale } from '../locale-provider';
import { text } from '../../lib/marketing/site';
import { DashboardFailure, DashboardSkeleton, useDashboardData } from '../dashboard/data';

export function CertificateHistory() {
  const { locale } = useLocale();
  const t = (en: string, ar: string) => text(locale, en, ar);
  const [cursor, setCursor] = useState('');
  const [previous, setPrevious] = useState<string[]>([]);
  const list = useDashboardData(
    'certificates/certificates/me' + (cursor ? '?cursor=' + cursor : ''),
    certificateListSchema,
  );
  const pending = list.data?.items.some((item) => item.status === 'PENDING');
  const last = useRef<string | null>(null);
  useEffect(() => {
    if (!list.data) return;
    const signature = list.data.items.map((item) => item.id + item.status + item.valid).join(',');
    if (last.current !== null && last.current !== signature)
      window.dispatchEvent(new Event('ventro:certificate-change'));
    last.current = signature;
  }, [list.data]);
  useEffect(() => {
    if (!pending) return;
    const timer = setTimeout(list.refresh, 3000);
    return () => clearTimeout(timer);
  }, [pending, list.refresh, list.data]);
  const status = (value: string, valid: boolean) =>
    ({
      PENDING: t('Preparing PDF', 'جارٍ إعداد PDF'),
      GENERATED: valid ? t('Generated', 'تم الإصدار') : t('Not valid', 'غير صالحة'),
      REVOKED: t('Revoked', 'ملغاة'),
      FAILED: t('Generation failed', 'تعذر الإصدار'),
    })[value] ?? value;
  return (
    <section className="dash-panel mt-5">
      <h3>{t('Certificate history', 'سجل الشهادات')}</h3>
      <Button variant="ghost" disabled={list.loading} onClick={list.refresh}>
        {t('Refresh certificates', 'تحديث الشهادات')}
      </Button>
      {list.loading && <DashboardSkeleton locale={locale} compact />}
      {list.error && <DashboardFailure status={list.error} retry={list.refresh} t={t} />}
      {list.data && (
        <>
          {!list.data.items.length && <p>{t('No certificates yet.', 'لا توجد شهادات بعد.')}</p>}
          <ul className="grid gap-3 mt-5">
            {list.data.items.map((item) => (
              <li key={item.id}>
                <strong>{item.eventTitle}</strong>
                {' · '}
                {status(item.status, item.valid)}
                {item.valid && (
                  <>
                    {' · '}
                    <a href={'/api/certificates/certificates/' + item.id + '/download'}>
                      {t('Download PDF', 'تنزيل PDF')}
                    </a>
                  </>
                )}
                {item.issuedAt && (
                  <>
                    {' · '}
                    <a href={'/' + locale + '/certificates/verify/' + item.verificationId}>
                      {t('Verify', 'تحقق')}
                    </a>
                  </>
                )}
              </li>
            ))}
          </ul>
          <div className="flex gap-3 mt-5">
            {!!previous.length && (
              <Button
                variant="ghost"
                onClick={() => {
                  setCursor(previous.at(-1)!);
                  setPrevious(previous.slice(0, -1));
                }}
              >
                {t('Previous', 'السابق')}
              </Button>
            )}
            {list.data.nextCursor && (
              <Button
                variant="ghost"
                onClick={() => {
                  setPrevious([...previous, cursor]);
                  setCursor(list.data!.nextCursor!);
                }}
              >
                {t('Next', 'التالي')}
              </Button>
            )}
          </div>
        </>
      )}
    </section>
  );
}
