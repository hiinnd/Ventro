import Link from 'next/link';
import { notFound } from 'next/navigation';
import { publicOrganizationSchema, type Locale } from '@ventro/types';
import { Badge } from '@ventro/ui';
import { authApiUrl } from '../../../../lib/auth/server';
export const dynamic = 'force-dynamic';
export default async function Page({
  params,
}: {
  params: Promise<{ locale: Locale; slug: string }>;
}) {
  const { locale, slug } = await params;
  if (
    !['ar', 'en'].includes(locale) ||
    !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) ||
    slug.length > 80
  )
    notFound();
  const response = await fetch(
    new URL('/api/v1/public/organizations/' + slug, authApiUrl('session')),
    {
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(6000),
    },
  );
  if (response.status === 404) notFound();
  if (!response.ok) throw new Error('Organization temporarily unavailable');
  const organization = publicOrganizationSchema.parse(await response.json());
  const t = (en: string, ar: string) => (locale === 'ar' ? ar : en);
  return (
    <main className="m-page-shell">
      <Link className="ui-focus" href={'/' + locale + '/events'}>
        {t('Explore events', 'استكشف الفعاليات')}
      </Link>
      <article className="m-page-hero">
        <p className="m-eyebrow">VENTRO / {t('ORGANIZATION', 'المؤسسة')}</p>
        <h1>{organization.name}</h1>
        <Badge>{t('Verified organization', 'مؤسسة موثّقة')}</Badge>
        <p>{organization.description}</p>
        <a className="ui-focus" href={organization.website} rel="noopener noreferrer">
          {t('Organization website', 'موقع المؤسسة')}
        </a>
        <p>
          {t(
            'Organization identity was reviewed by VENTRO. Verification is not a guarantee of individual event quality.',
            'راجعت VENTRO هوية المؤسسة. التوثيق لا يُعد ضمانًا لجودة كل فعالية.',
          )}
        </p>
      </article>
    </main>
  );
}
