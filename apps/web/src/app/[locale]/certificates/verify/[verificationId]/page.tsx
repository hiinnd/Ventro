import { notFound } from 'next/navigation';
import { readCertificateVerification } from '../../../../../lib/certificates/public';
import { text } from '../../../../../lib/marketing/site';
export const dynamic = 'force-dynamic';
export default async function Page({
  params,
}: {
  params: Promise<{ locale: string; verificationId: string }>;
}) {
  const { locale: language, verificationId } = await params;
  const locale = language === 'ar' ? 'ar' : 'en';
  const t = (en: string, ar: string) => text(locale, en, ar);
  const result = await readCertificateVerification(verificationId);
  if (result.status === 404) notFound();
  if (!('data' in result) || !result.data)
    throw new Error('Certificate verification temporarily unavailable');
  const certificate = result.data;
  const date = (value: string) =>
    new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(
      new Date(value),
    );
  return (
    <main className="container py-16">
      <p className="dash-eyebrow">VENTRO / CERTIFICATE VERIFICATION</p>
      <h1>
        {certificate.valid
          ? t('Valid certificate', 'شهادة صالحة')
          : t('Certificate is not valid', 'الشهادة غير صالحة')}
      </h1>
      <p>
        {certificate.recipientName} · {certificate.eventTitle}
      </p>
      <p>{certificate.organizationName}</p>
      <p>
        {certificate.revokedAt
          ? t('Revoked ', 'أُلغيت في ') + date(certificate.revokedAt)
          : certificate.issuedAt
            ? t('Issued ', 'صدرت في ') + date(certificate.issuedAt)
            : t('No completed issuance.', 'لم يكتمل إصدار هذه الشهادة.')}
      </p>
    </main>
  );
}
