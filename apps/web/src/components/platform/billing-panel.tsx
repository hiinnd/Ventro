'use client';
import { useState } from 'react';
import { billingOverviewSchema, type Locale } from '@ventro/types';
import { Badge, Button, Card, FormField, Textarea } from '@ventro/ui';
import {
  copy,
  foundationRequest,
  messageSchema,
  statusLabel,
  useFoundation,
  useFoundationAction,
} from './foundation-client';

export function BillingPanel({
  locale,
  organizationId,
  platform = false,
}: {
  locale: Locale;
  organizationId: string;
  platform?: boolean;
}) {
  const [page, setPage] = useState(1),
    [reason, setReason] = useState('');
  const path = platform
    ? 'platform/subscriptions/' + organizationId
    : 'organizations/' + organizationId + '/billing';
  const state = useFoundation(path + '?page=' + page, billingOverviewSchema, locale),
    action = useFoundationAction(locale),
    t = copy(locale);
  const data = state.data;
  return (
    <Card className="workspace-panel">
      <div className="workspace-panel-heading">
        <h2>{t('Subscription and usage', 'الاشتراك والاستخدام')}</h2>
        <p>
          {t(
            'Foundation plans. Payments are disabled. History records access changes, not invoices or payments.',
            'خطط تأسيسية. المدفوعات معطّلة. السجل يوثّق تغييرات الوصول، ولا يمثل فواتير أو مدفوعات.',
          )}
        </p>
      </div>
      {state.state}
      {action.notice}
      {data && (
        <div className="workspace-stack">
          <p>
            <Badge>{statusLabel(locale, data.plan)}</Badge> ·{' '}
            {statusLabel(locale, data.subscription?.state ?? 'ACTIVE')}
          </p>
          {data.subscription?.endsAt && (
            <p>
              {t('Grant expiry: ', 'انتهاء المنحة: ')}
              <time dateTime={data.subscription.endsAt}>
                {new Date(data.subscription.endsAt).toLocaleString(
                  locale === 'ar' ? 'ar-JO' : 'en-JO',
                )}
              </time>
            </p>
          )}
          <p>
            {t('Published events: ', 'الفعاليات المنشورة: ')}
            {data.usage.publishedEvents} / {data.limits.publishedEvents} ·{' '}
            {t('Members: ', 'الأعضاء: ')}
            {data.usage.members} / {data.limits.members} ·{' '}
            {t('Registrations per event: ', 'التسجيلات لكل فعالية: ')}
            {data.limits.registrationsPerEvent}
          </p>
          <p className="workspace-muted">
            {t(
              'Existing records remain accessible above a limit. New publishing, membership and registrations follow the effective plan. All core features remain available.',
              'تبقى السجلات الحالية متاحة عند تجاوز الحد. يخضع النشر والعضوية والتسجيل الجديد للخطة الفعلية. جميع المزايا الأساسية متاحة.',
            )}
          </p>
          <div className="workspace-org-grid">
            {Object.entries(data.catalog).map(([plan, limits]) => (
              <Card className="workspace-org-card" key={plan}>
                <h3>{statusLabel(locale, plan)}</h3>
                <p>
                  {t(
                    'Published events / members / registrations per event',
                    'فعاليات منشورة / أعضاء / تسجيلات لكل فعالية',
                  )}
                </p>
                <p>
                  {limits.publishedEvents} / {limits.members} / {limits.registrationsPerEvent}
                </p>
              </Card>
            ))}
          </div>
          {!platform &&
            data.subscription &&
            data.plan !== 'FREE' &&
            !['CANCELLED', 'PAST_DUE', 'EXPIRED'].includes(data.subscription.state) && (
              <form
                className="workspace-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  void action.run(async () => {
                    await foundationRequest(path + '/cancel', messageSchema, 'POST', { reason });
                    state.refresh();
                    setReason('');
                  });
                }}
              >
                <FormField label={t('Cancellation reason', 'سبب الإلغاء')} required>
                  <Textarea
                    value={reason}
                    minLength={5}
                    maxLength={500}
                    required
                    onChange={(event) => setReason(event.target.value)}
                  />
                </FormField>
                <Button variant="outline" disabled={action.pending}>
                  {t('End grant at expiry', 'إنهاء المنحة عند انتهاء مدتها')}
                </Button>
              </form>
            )}
          {!platform && (
            <p>
              {t(
                'Request a plan change through Support in your account. Manual grants do not charge you.',
                'اطلب تغيير الخطة عبر الدعم في حسابك. المنح اليدوية لا تفرض رسومًا عليك.',
              )}
            </p>
          )}
          <h3 className="font-semibold">{t('Access history', 'سجل الوصول')}</h3>
          {data.history.items.length === 0 && (
            <p>{t('No subscription changes recorded.', 'لا توجد تغييرات اشتراك مسجلة.')}</p>
          )}
          {data.history.items.map((item) => (
            <div key={item.id} className="workspace-access-note">
              <div>
                <p>
                  {statusLabel(locale, item.plan)} · {statusLabel(locale, item.state)} ·{' '}
                  {new Date(item.createdAt).toLocaleString(locale === 'ar' ? 'ar-JO' : 'en-JO')}
                </p>
                <p className="break-words">{item.reason}</p>
              </div>
            </div>
          ))}
          {data.history.total > 25 && (
            <div className="flex flex-wrap gap-3">
              <Button variant="outline" disabled={page === 1} onClick={() => setPage(page - 1)}>
                {t('Previous page', 'الصفحة السابقة')}
              </Button>
              <span>
                {page} / {Math.ceil(data.history.total / 25)}
              </span>
              <Button
                variant="outline"
                disabled={page * 25 >= data.history.total}
                onClick={() => setPage(page + 1)}
              >
                {t('Next page', 'الصفحة التالية')}
              </Button>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}
