'use client';
import { useState } from 'react';
import { z } from 'zod';
import { supportListSchema, type Locale } from '@ventro/types';
import { Badge, Button, Card, FormField, Input, Modal, Textarea } from '@ventro/ui';
import {
  copy,
  foundationRequest,
  statusLabel,
  useFoundation,
  useFoundationAction,
} from './foundation-client';
const receipt = z.object({ id: z.uuid() });
export function AccountSupport({ locale }: { locale: Locale }) {
  const [open, setOpen] = useState(false),
    t = copy(locale);
  return (
    <Modal
      open={open}
      onOpenChange={setOpen}
      trigger={<Button variant="outline">{t('Support and reports', 'الدعم والبلاغات')}</Button>}
      title={t('Support and reports', 'الدعم والبلاغات')}
      description={t(
        'Contact platform support, review replies or report an event.',
        'تواصل مع دعم المنصة، وراجع الردود، أو أبلغ عن فعالية.',
      )}
      closeLabel={t('Close dialog', 'إغلاق النافذة')}
    >
      {open && <SupportContents locale={locale} />}
    </Modal>
  );
}
function SupportContents({ locale }: { locale: Locale }) {
  const t = copy(locale),
    [page, setPage] = useState(1),
    [subject, setSubject] = useState(''),
    [message, setMessage] = useState(''),
    [eventUrl, setEventUrl] = useState(''),
    [reason, setReason] = useState('');
  const list = useFoundation('support?page=' + page, supportListSchema, locale),
    action = useFoundationAction(locale);
  return (
    <div className="workspace-stack">
      {action.notice}
      <form
        className="workspace-form"
        onSubmit={(event) => {
          event.preventDefault();
          void action.run(async () => {
            await foundationRequest('support', receipt, 'POST', { subject, message });
            setSubject('');
            setMessage('');
            setPage(1);
            list.refresh();
          });
        }}
      >
        <FormField label={t('Subject', 'الموضوع')} required>
          <Input
            required
            minLength={5}
            maxLength={180}
            value={subject}
            onChange={(event) => setSubject(event.target.value)}
          />
        </FormField>
        <FormField label={t('Message', 'الرسالة')} required>
          <Textarea
            required
            minLength={10}
            maxLength={4000}
            value={message}
            onChange={(event) => setMessage(event.target.value)}
          />
        </FormField>
        <Button disabled={action.pending}>{t('Send support request', 'إرسال طلب دعم')}</Button>
      </form>
      <h2 className="font-semibold">{t('Your requests', 'طلباتك')}</h2>
      {list.state}
      {list.data?.items.length === 0 && (
        <p>{t('No support requests yet.', 'لا توجد طلبات دعم بعد.')}</p>
      )}
      {list.data?.items.map((item) => (
        <Card key={item.id} className="workspace-org-card">
          <h3>{item.subject}</h3>
          <Badge>{statusLabel(locale, item.state)}</Badge>
          <p className="whitespace-pre-wrap break-words">{item.message}</p>
          {item.response && (
            <p className="whitespace-pre-wrap break-words">
              {t('Support response: ', 'رد الدعم: ')}
              {item.response}
            </p>
          )}
        </Card>
      ))}
      {list.data && list.data.total > 25 && (
        <div className="flex flex-wrap gap-3">
          <Button variant="outline" disabled={page === 1} onClick={() => setPage(page - 1)}>
            {t('Previous page', 'الصفحة السابقة')}
          </Button>
          <Button
            variant="outline"
            disabled={page * 25 >= list.data.total}
            onClick={() => setPage(page + 1)}
          >
            {t('Next page', 'الصفحة التالية')}
          </Button>
        </div>
      )}
      <form
        className="workspace-form"
        onSubmit={(event) => {
          event.preventDefault();
          void action.run(async () => {
            const url = new URL(eventUrl, window.location.origin),
              match = /^\/(en|ar)\/events\/([a-z0-9-]+)\/?$/.exec(url.pathname);
            if (url.origin !== window.location.origin || !match)
              throw new Error('Invalid event link');
            await foundationRequest('reports', receipt, 'POST', { eventSlug: match[2], reason });
            setEventUrl('');
            setReason('');
          });
        }}
      >
        <h2 className="font-semibold">{t('Report an event', 'الإبلاغ عن فعالية')}</h2>
        <FormField label={t('VENTRO event link', 'رابط فعالية VENTRO')} required>
          <Input
            type="url"
            dir="ltr"
            required
            maxLength={500}
            value={eventUrl}
            onChange={(event) => setEventUrl(event.target.value)}
          />
        </FormField>
        <FormField label={t('Report reason', 'سبب البلاغ')} required>
          <Textarea
            minLength={5}
            maxLength={500}
            required
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
        </FormField>
        <Button variant="outline" disabled={action.pending}>
          {t('Submit report', 'إرسال البلاغ')}
        </Button>
      </form>
    </div>
  );
}
