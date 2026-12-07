'use client';
import { useState } from 'react';
import { billingOverviewSchema, type Locale } from '@ventro/types';
import { Badge, Button, Card, FormField, Textarea } from '@ventro/ui';
import {
  copy,
  foundationRequest,
  messageSchema,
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
        <h2>{t('Free launch usage', 'استخدام الإطلاق المجاني')}</h2>
        <p>
          {t(
            'Free events only. These limits protect platform resources; no payment is needed.',
            'الفعاليات مجانية فقط. تحمي هذه الحدود موارد المنصة، ولا يلزم أي دفع.',
          )}
        </p>
      </div>
      {state.state}
      {action.notice}
      {data && (
        <div className="workspace-stack">
          <p>
            <Badge>{t('Free launch', 'إطلاق مجاني')}</Badge>
          </p>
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
              'Existing records remain accessible above a safety limit. New publishing, membership and registrations follow the free launch limits.',
              'تبقى السجلات الحالية متاحة عند تجاوز حد الأمان. يخضع النشر والعضوية والتسجيل الجديد لحدود الإطلاق المجاني.',
            )}
          </p>
          <div className="workspace-org-grid">
            <Card className="workspace-org-card">
              <h3>{t('Free launch limits', 'حدود الإطلاق المجاني')}</h3>
              <p>
                {t(
                  'Published events / members / registrations per event',
                  'فعاليات منشورة / أعضاء / تسجيلات لكل فعالية',
                )}
              </p>
              <p>
                {data.limits.publishedEvents} / {data.limits.members} /{' '}
                {data.limits.registrationsPerEvent}
              </p>
            </Card>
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
                'All currently available events and registrations are free.',
                'كل الفعاليات والتسجيلات المتاحة حاليًا مجانية.',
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
                  {t('Historical access change', 'تغيير وصول سابق')} ·{' '}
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
