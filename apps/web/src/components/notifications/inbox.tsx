'use client';
import { useEffect, useId, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { z } from 'zod';
import {
  deliveryHistorySchema,
  notificationListSchema,
  notificationPreferencesSchema,
  type Locale,
  type NotificationPreferences,
} from '@ventro/types';
import {
  Button,
  FormField,
  Modal,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@ventro/ui';
import { WorkspaceLink as Link } from '../organizations/workspace-link';
import { text } from '../../lib/marketing/site';
import {
  dashboardRequest,
  DashboardFailure,
  DashboardSkeleton,
  useDashboardData,
} from '../dashboard/data';

const messageSchema = z.object({ message: z.string() });
const changed = () => window.dispatchEvent(new Event('ventro:notifications-changed'));
export function useNotificationSummary(organizationId?: string) {
  const data = useDashboardData(
    'notifications?limit=1' + (organizationId ? '&organizationId=' + organizationId : ''),
    notificationListSchema,
  );
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === 'visible') data.refresh();
    };
    window.addEventListener('ventro:notifications-changed', refresh);
    const timer = setInterval(refresh, 30000);
    return () => {
      clearInterval(timer);
      window.removeEventListener('ventro:notifications-changed', refresh);
    };
  }, [data.refresh]);
  return data;
}
export function NotificationCenter({ locale }: { locale: Locale }) {
  const [open, setOpen] = useState(false);
  const eventId = useSearchParams().get('eventId');
  useEffect(() => setOpen(false), [eventId]);
  const summary = useNotificationSummary();
  const t = (en: string, ar: string) => text(locale, en, ar);
  return (
    <>
      <Button
        variant="outline"
        className="mb-5 ms-3"
        onClick={() => {
          summary.refresh();
          setOpen(true);
        }}
      >
        {t('Notifications', 'الإشعارات')}
        {summary.data && summary.data.unreadCount > 0
          ? ' (' + new Intl.NumberFormat(locale).format(summary.data.unreadCount) + ')'
          : ''}
      </Button>
      <Modal
        open={open}
        onOpenChange={setOpen}
        title={t('Notifications', 'الإشعارات')}
        description={t(
          'Your inbox, email preferences and recent delivery history.',
          'صندوق الإشعارات وتفضيلات البريد وسجل التسليم الأخير.',
        )}
        closeLabel={t('Close notifications', 'إغلاق الإشعارات')}
      >
        {open && <NotificationInbox locale={locale} />}
      </Modal>
    </>
  );
}
export function NotificationInbox({
  locale,
  organizationId,
}: {
  locale: Locale;
  organizationId?: string;
}) {
  const t = (en: string, ar: string) => text(locale, en, ar);
  const heading = useId();
  const [mode, setMode] = useState<'inbox' | 'preferences' | 'deliveries'>('inbox');
  const [filter, setFilter] = useState('ALL');
  const [cursor, setCursor] = useState(''),
    [previous, setPrevious] = useState<string[]>([]);
  const [deliveryCursor, setDeliveryCursor] = useState(''),
    [deliveryPrevious, setDeliveryPrevious] = useState<string[]>([]);
  const [pending, setPending] = useState(false),
    [error, setError] = useState(''),
    [success, setSuccess] = useState('');
  const busy = useRef(false),
    dirty = useRef(false),
    mounted = useRef(true),
    controller = useRef<AbortController | null>(null);
  const [settings, setSettings] = useState<NotificationPreferences | null>(null);
  const params = new URLSearchParams({ filter });
  if (organizationId) params.set('organizationId', organizationId);
  if (cursor) params.set('cursor', cursor);
  const deliveryParams = new URLSearchParams();
  if (organizationId) deliveryParams.set('organizationId', organizationId);
  if (deliveryCursor) deliveryParams.set('cursor', deliveryCursor);
  const list = useDashboardData(
    mode === 'inbox' ? 'notifications?' + params : null,
    notificationListSchema,
  );
  const preferences = useDashboardData(
    mode === 'preferences' ? 'notifications/preferences' : null,
    notificationPreferencesSchema,
  );
  const deliveries = useDashboardData(
    mode === 'deliveries' ? 'notifications/deliveries?' + deliveryParams : null,
    deliveryHistorySchema,
  );
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      controller.current?.abort();
    };
  }, []);
  useEffect(() => {
    if (preferences.data && !dirty.current) setSettings(preferences.data);
  }, [preferences.data]);
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState !== 'visible' || busy.current) return;
      if (mode === 'inbox' && !cursor) list.refresh();
      if (mode === 'deliveries' && !deliveryCursor) deliveries.refresh();
    }, 15000);
    return () => clearInterval(timer);
  }, [mode, cursor, deliveryCursor, list.refresh, deliveries.refresh]);
  async function perform(operation: (signal: AbortSignal) => Promise<void>) {
    if (busy.current) return;
    const active = new AbortController();
    controller.current = active;
    busy.current = true;
    setPending(true);
    setError('');
    setSuccess('');
    try {
      await operation(active.signal);
    } catch {
      if (mounted.current && !active.signal.aborted)
        setError(t('Unable to save this change. Please retry.', 'تعذر حفظ التغيير. حاول مجددًا.'));
    } finally {
      busy.current = false;
      if (mounted.current) setPending(false);
    }
  }
  const format = new Intl.NumberFormat(locale === 'ar' ? 'ar-EG' : 'en-US');
  const date = (value: string) =>
    new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(
      new Date(value),
    );
  const labels: Record<string, string> = {
    REGISTRATION_CONFIRMED: t('Registration confirmed', 'تأكيد التسجيل'),
    TICKET_ISSUED: t('Ticket issued', 'إصدار التذكرة'),
    EVENT_REMINDER: t('Event reminder', 'تذكير بالفعالية'),
    EVENT_UPDATED: t('Event update', 'تحديث الفعالية'),
    EVENT_CANCELLED: t('Event cancelled', 'إلغاء الفعالية'),
    CERTIFICATE_ISSUED: t('Certificate issued', 'إصدار الشهادة'),
    ORGANIZATION_INVITATION: t('Team invitation', 'دعوة الفريق'),
    VERIFY_EMAIL: t('Email verification', 'تأكيد البريد'),
    PASSWORD_RESET: t('Password reset', 'استعادة كلمة المرور'),
    PASSWORD_CHANGED: t('Password changed', 'تغيير كلمة المرور'),
    ORGANIZATION_INVITE: t('Team invitation', 'دعوة الفريق'),
    EVENT_NOTIFICATION: t('Registration confirmation', 'تأكيد التسجيل'),
    CERTIFICATE_NOTIFICATION: t('Certificate notification', 'إشعار الشهادة'),
  };
  const statuses: Record<string, string> = {
    PENDING: t('Waiting for automatic retry', 'بانتظار المحاولة الآلية'),
    PROCESSING: t('Sending', 'قيد الإرسال'),
    SENT: t('Accepted by email provider', 'قبله مزوّد البريد'),
    FAILED: t('Failed', 'فشل الإرسال'),
    CANCELLED: t('Cancelled or expired', 'ملغى أو منتهي'),
  };
  return (
    <section className="grid gap-4" aria-labelledby={heading}>
      <h2 id={heading}>{t('Your notifications', 'إشعاراتك')}</h2>
      <div className="flex flex-wrap gap-3">
        {(['inbox', 'preferences', 'deliveries'] as const).map((value) => (
          <Button
            key={value}
            size="sm"
            variant={mode === value ? 'default' : 'outline'}
            aria-pressed={mode === value}
            disabled={pending}
            onClick={() => {
              setMode(value);
              setError('');
              setSuccess('');
            }}
          >
            {value === 'inbox'
              ? t('Inbox', 'صندوق الإشعارات')
              : value === 'preferences'
                ? t('Email preferences', 'تفضيلات البريد')
                : t('Delivery history', 'سجل التسليم')}
          </Button>
        ))}
      </div>
      {error && <p role="alert">{error}</p>}
      {success && <p role="status">{success}</p>}
      {mode === 'inbox' && (
        <>
          <div className="flex flex-wrap gap-3">
            <Select
              value={filter}
              onValueChange={(value) => {
                setFilter(value);
                setCursor('');
                setPrevious([]);
              }}
            >
              <FormField label={t('Notification filter', 'تصفية الإشعارات')}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
              </FormField>
              <SelectContent>
                <SelectItem value="ALL">{t('All notifications', 'جميع الإشعارات')}</SelectItem>
                <SelectItem value="UNREAD">{t('Unread only', 'غير المقروءة فقط')}</SelectItem>
              </SelectContent>
            </Select>
            <Button
              size="sm"
              variant="outline"
              disabled={pending || list.loading}
              onClick={() => {
                setCursor('');
                setPrevious([]);
                list.refresh();
              }}
            >
              {t('Refresh inbox', 'تحديث الصندوق')}
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={pending || !list.data?.unreadCount}
              onClick={() =>
                void perform(async (signal) => {
                  await dashboardRequest('notifications/read-all', messageSchema, {
                    body: organizationId ? { organizationId } : {},
                    signal,
                  });
                  if (!mounted.current) return;
                  setCursor('');
                  setPrevious([]);
                  list.refresh();
                  changed();
                  setSuccess(t('Notifications marked as read.', 'تم تحديد الإشعارات كمقروءة.'));
                })
              }
            >
              {t('Mark all as read', 'تحديد الكل كمقروء')}
            </Button>
          </div>
          {list.loading && <DashboardSkeleton locale={locale} compact />}
          {list.error && <DashboardFailure status={list.error} retry={list.refresh} t={t} />}
          {list.data && (
            <>
              <p className="dash-small-muted">
                {t('Unread: ', 'غير المقروءة: ')}
                {format.format(list.data.unreadCount)}
              </p>
              {!list.data.items.length && (
                <p>{t('No notifications match this filter.', 'لا توجد إشعارات تطابق التصفية.')}</p>
              )}
              {list.data.items.map((item) => (
                <article key={item.id} className="dash-panel break-words">
                  <h3>
                    {item.kind === 'EVENT_UPDATED' && item.actionUrl.includes('/platform')
                      ? item.title
                      : labels[item.kind]}
                  </h3>
                  <p>{item.body}</p>
                  <p className="dash-small-muted">
                    <time dateTime={item.createdAt}>{date(item.createdAt)}</time> ·{' '}
                    {item.readAt ? t('Read', 'مقروء') : t('Unread', 'غير مقروء')}
                  </p>
                  <div className="flex flex-wrap gap-3">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={pending}
                      onClick={() =>
                        void perform(async (signal) => {
                          await dashboardRequest('notifications/' + item.id, messageSchema, {
                            method: 'PATCH',
                            body: { read: !item.readAt },
                            signal,
                          });
                          if (mounted.current) {
                            list.refresh();
                            changed();
                          }
                        })
                      }
                    >
                      {item.readAt
                        ? t('Mark as unread', 'تحديد كغير مقروء')
                        : t('Mark as read', 'تحديد كمقروء')}
                    </Button>
                    {item.actionUrl && (
                      <Link
                        className="ui-focus underline"
                        href={item.actionUrl.replace(/^\/(en|ar)\//, '/' + locale + '/')}
                      >
                        {t('Open notification', 'فتح الإشعار')}
                      </Link>
                    )}
                  </div>
                </article>
              ))}
              <div className="flex flex-wrap gap-3">
                {!!previous.length && (
                  <Button
                    variant="ghost"
                    disabled={pending}
                    onClick={() => {
                      setCursor(previous.at(-1)!);
                      setPrevious(previous.slice(0, -1));
                    }}
                  >
                    {t('Previous notifications', 'الإشعارات السابقة')}
                  </Button>
                )}
                {list.data.nextCursor && (
                  <Button
                    variant="ghost"
                    disabled={pending}
                    onClick={() => {
                      setPrevious([...previous, cursor]);
                      setCursor(list.data!.nextCursor!);
                    }}
                  >
                    {t('Next notifications', 'الإشعارات التالية')}
                  </Button>
                )}
              </div>
            </>
          )}
        </>
      )}
      {mode === 'preferences' && (
        <>
          <p>
            {t(
              'Email choices apply to your account across organizations. In-app notifications remain available. Verification, password reset and security messages cannot be disabled here.',
              'تفضيلات البريد تخص حسابك في جميع المؤسسات. تبقى الإشعارات داخل التطبيق متاحة. لا يمكن تعطيل رسائل تأكيد البريد واستعادة كلمة المرور والأمان هنا.',
            )}
          </p>
          {preferences.loading && <DashboardSkeleton locale={locale} compact />}
          {preferences.error && (
            <DashboardFailure status={preferences.error} retry={preferences.refresh} t={t} />
          )}
          {settings && (
            <>
              {(
                ['registrationEmail', 'eventEmail', 'certificateEmail', 'invitationEmail'] as const
              ).map((key) => (
                <label className="block mt-3" key={key}>
                  <input
                    type="checkbox"
                    checked={settings[key]}
                    disabled={pending || preferences.loading}
                    onChange={(event) => {
                      dirty.current = true;
                      setSettings({ ...settings, [key]: event.target.checked });
                    }}
                  />{' '}
                  {key === 'registrationEmail'
                    ? t('Registration emails', 'رسائل التسجيل')
                    : key === 'eventEmail'
                      ? t(
                          'Event reminders, updates and cancellations',
                          'تذكيرات الفعاليات وتحديثاتها وإلغاؤها',
                        )
                      : key === 'certificateEmail'
                        ? t('Certificate emails', 'رسائل الشهادات')
                        : t('Team invitation emails', 'رسائل دعوات الفريق')}
                </label>
              ))}
              <Button
                disabled={pending || preferences.loading}
                onClick={() =>
                  void perform(async (signal) => {
                    const saved = await dashboardRequest(
                      'notifications/preferences',
                      notificationPreferencesSchema,
                      { method: 'PATCH', body: settings, signal },
                    );
                    if (mounted.current) {
                      setSettings(saved);
                      dirty.current = false;
                      setSuccess(t('Email preferences saved.', 'تم حفظ تفضيلات البريد.'));
                    }
                  })
                }
              >
                {t('Save email preferences', 'حفظ تفضيلات البريد')}
              </Button>
            </>
          )}
        </>
      )}
      {mode === 'deliveries' && (
        <>
          <p>
            {t(
              'Recent email attempts, retained for seven days. Provider acceptance does not confirm inbox delivery. Pending attempts retry automatically with backoff; failed or expired deliveries are not resent from this view.',
              'محاولات البريد الأخيرة محفوظة لسبعة أيام. قبول المزوّد لا يؤكد وصول الرسالة إلى صندوق الوارد. تُعاد المحاولات المعلقة آليًا بفواصل متزايدة، ولا يُعاد إرسال الرسائل الفاشلة أو المنتهية من هذه النافذة.',
            )}
          </p>
          <Button
            variant="outline"
            size="sm"
            disabled={deliveries.loading}
            onClick={deliveries.refresh}
          >
            {t('Refresh delivery history', 'تحديث سجل التسليم')}
          </Button>
          {deliveries.loading && <DashboardSkeleton locale={locale} compact />}
          {deliveries.error && (
            <DashboardFailure status={deliveries.error} retry={deliveries.refresh} t={t} />
          )}
          {deliveries.data && (
            <>
              {!deliveries.data.items.length && (
                <p>
                  {t(
                    'No email attempts in this history window.',
                    'لا توجد محاولات بريد خلال فترة السجل.',
                  )}
                </p>
              )}
              {deliveries.data.items.map((item) => (
                <article className="dash-panel break-words" key={item.id}>
                  <h3>{labels[item.kind]}</h3>
                  <p>
                    {['PENDING', 'PROCESSING'].includes(item.status) &&
                    Date.parse(item.expiresAt) <= Date.now()
                      ? t(
                          'Expired; no further delivery attempts',
                          'انتهت الصلاحية؛ لن تجري محاولات أخرى',
                        )
                      : statuses[item.status]}
                  </p>
                  <p className="dash-small-muted">
                    <time dateTime={item.createdAt}>{date(item.createdAt)}</time> ·{' '}
                    {t('Attempts: ', 'المحاولات: ')}
                    {format.format(item.attempts)}
                  </p>
                  {item.providerAcceptedAt && (
                    <p>
                      {t('Provider accepted at: ', 'وقت قبول المزوّد: ')}
                      <time dateTime={item.providerAcceptedAt}>
                        {date(item.providerAcceptedAt)}
                      </time>
                    </p>
                  )}
                  {item.status === 'PENDING' && Date.parse(item.expiresAt) > Date.now() && (
                    <p>
                      {t('Next eligible attempt: ', 'موعد أهلية المحاولة التالية: ')}
                      <time dateTime={item.nextAttemptAt}>{date(item.nextAttemptAt)}</time> ·{' '}
                      {t('Expires: ', 'ينتهي: ')}
                      {date(item.expiresAt)}
                    </p>
                  )}
                  {item.lastFailureCode && /^[A-Z0-9_]{1,40}$/.test(item.lastFailureCode) && (
                    <p>
                      {t('Failure code: ', 'رمز الإخفاق: ')}
                      <code>{item.lastFailureCode}</code>
                    </p>
                  )}
                </article>
              ))}
              <div className="flex flex-wrap gap-3">
                {!!deliveryPrevious.length && (
                  <Button
                    variant="ghost"
                    onClick={() => {
                      setDeliveryCursor(deliveryPrevious.at(-1)!);
                      setDeliveryPrevious(deliveryPrevious.slice(0, -1));
                    }}
                  >
                    {t('Previous deliveries', 'المحاولات السابقة')}
                  </Button>
                )}
                {deliveries.data.nextCursor && (
                  <Button
                    variant="ghost"
                    onClick={() => {
                      setDeliveryPrevious([...deliveryPrevious, deliveryCursor]);
                      setDeliveryCursor(deliveries.data!.nextCursor!);
                    }}
                  >
                    {t('Next deliveries', 'المحاولات التالية')}
                  </Button>
                )}
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}
