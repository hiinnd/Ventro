'use client';
import { useEffect, useRef, useState } from 'react';
import {
  certificateIssuedSchema,
  certificateListSchema,
  certificateRevokedSchema,
  certificateTemplateSchema,
  certificateTemplatesSchema,
  eventListSchema,
  eventSchema,
  hasOrganizationPermission,
  type CertificateSummary,
  type Locale,
  type Organization,
} from '@ventro/types';
import { Button, Input, Modal } from '@ventro/ui';
import { text } from '../../lib/marketing/site';
import {
  dashboardRequest,
  DashboardFailure,
  DashboardSkeleton,
  useDashboardData,
} from '../dashboard/data';

export function OrganizerCertificates({
  organization,
  locale,
}: {
  organization: Organization;
  locale: Locale;
}) {
  const t = (en: string, ar: string) => text(locale, en, ar);
  const [eventId, setEventId] = useState(''),
    [name, setName] = useState(''),
    [body, setBody] = useState('');
  const [hours, setHours] = useState('0'),
    [required, setRequired] = useState<string[]>([]),
    [eventCheckIn, setEventCheckIn] = useState(true);
  const [templateId, setTemplateId] = useState(''),
    [cursor, setCursor] = useState(''),
    [previous, setPrevious] = useState<string[]>([]);
  const [pending, setPending] = useState(false),
    [message, setMessage] = useState(''),
    [revoke, setRevoke] = useState<CertificateSummary>(),
    [reason, setReason] = useState('');
  const busy = useRef(false);
  const canManage = hasOrganizationPermission(organization.role, 'events:write');
  const events = useDashboardData(
    'organizations/' + organization.id + '/events',
    eventListSchema,
    undefined,
    true,
  );
  const event = useDashboardData(
    eventId ? 'organizations/' + organization.id + '/events/' + eventId : null,
    eventSchema,
  );
  const base = eventId
    ? 'certificates/organizations/' + organization.id + '/events/' + eventId
    : null;
  const templates = useDashboardData(
    base ? base + '/certificate-templates' : null,
    certificateTemplatesSchema,
  );
  const certificates = useDashboardData(
    base ? base + '/certificates' + (cursor ? '?cursor=' + cursor : '') : null,
    certificateListSchema,
  );
  const preparing = certificates.data?.items.some((item) => item.status === 'PENDING');
  useEffect(() => {
    if (!preparing) return;
    const timer = setTimeout(certificates.refresh, 3000);
    return () => clearTimeout(timer);
  }, [preparing, certificates.refresh, certificates.data]);
  async function action(work: () => Promise<void>) {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setMessage('');
    try {
      await work();
    } catch {
      setMessage(
        t(
          'Certificate request was not accepted. Check your permissions and rules.',
          'لم يُقبل طلب الشهادة. تحقق من صلاحياتك وقواعد الأهلية.',
        ),
      );
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  const state = (item: CertificateSummary) =>
    ({
      PENDING: t('Preparing PDF', 'جارٍ إعداد PDF'),
      GENERATED: item.valid ? t('Generated', 'تم الإصدار') : t('Not valid', 'غير صالحة'),
      REVOKED: t('Revoked', 'ملغاة'),
      FAILED: t('Generation failed', 'تعذر الإصدار'),
    })[item.status];
  return (
    <section className="grid gap-5 mb-5">
      <div className="dash-panel">
        <p className="dash-eyebrow">VENTRO / CERTIFICATES</p>
        <h2>{t('Event certificates', 'شهادات الفعالية')}</h2>
        {events.loading && <DashboardSkeleton locale={locale} compact />}
        {events.error && <DashboardFailure status={events.error} retry={events.refresh} t={t} />}
        {events.data && (
          <label className="block mt-3">
            {t('Select event', 'اختر فعالية')}
            <select
              aria-label={t('Certificate event', 'فعالية الشهادات')}
              value={eventId}
              disabled={pending}
              onChange={(e) => {
                setEventId(e.target.value);
                setTemplateId('');
                setRequired([]);
                setCursor('');
                setPrevious([]);
                setMessage('');
                setName('');
                setBody('');
                setHours('0');
              }}
            >
              <option value="">{t('Select event', 'اختر فعالية')}</option>
              {events.data.items.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.title}
                </option>
              ))}
            </select>
          </label>
        )}
        {message && <p role="status">{message}</p>}
      </div>
      {eventId && (
        <>
          {canManage && (
            <form
              className="dash-panel grid gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                void action(async () => {
                  const saved = await dashboardRequest(
                    base + '/certificate-templates',
                    certificateTemplateSchema,
                    {
                      body: {
                        name,
                        body,
                        learningHours: Number(hours),
                        requiresEventCheckIn: eventCheckIn,
                        requiredSessionIds: required,
                      },
                    },
                  );
                  setTemplateId(saved.id);
                  templates.refresh();
                  setMessage(t('Certificate rules saved.', 'تم حفظ قواعد الشهادة.'));
                });
              }}
            >
              <h3>{t('Certificate rules', 'قواعد الشهادة')}</h3>
              <label>
                {t('Template name', 'اسم القالب')}
                <Input
                  value={name}
                  required
                  maxLength={120}
                  onChange={(e) => setName(e.target.value)}
                  disabled={pending}
                />
              </label>
              <label>
                {t('Certificate text', 'نص الشهادة')}
                <textarea
                  className="ui-textarea"
                  value={body}
                  maxLength={2000}
                  onChange={(e) => setBody(e.target.value)}
                  disabled={pending}
                />
              </label>
              <label>
                {t('Learning hours', 'ساعات التعلم')}
                <Input
                  type="number"
                  min={0}
                  max={1000}
                  step="0.25"
                  value={hours}
                  required
                  onChange={(e) => setHours(e.target.value)}
                  disabled={pending}
                />
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={eventCheckIn}
                  disabled={pending}
                  onChange={(e) => setEventCheckIn(e.target.checked)}
                />{' '}
                {t('Require event check-in', 'اشتراط تسجيل حضور الفعالية')}
              </label>
              <p>
                {t(
                  'Staff-verified event or session attendance is always required.',
                  'يشترط دائمًا حضور فعلي للفعالية أو إحدى جلساتها موثق بواسطة الموظفين.',
                )}
              </p>
              {event.loading && <DashboardSkeleton locale={locale} compact />}
              {event.error && <DashboardFailure status={event.error} retry={event.refresh} t={t} />}
              {!!event.data?.sessions.length && (
                <fieldset>
                  <legend>{t('Required sessions', 'الجلسات المطلوبة')}</legend>
                  {event.data.sessions.map((session) => (
                    <label className="block mt-3" key={session.id}>
                      <input
                        type="checkbox"
                        disabled={pending}
                        checked={required.includes(session.id)}
                        onChange={(e) =>
                          setRequired((value) =>
                            e.target.checked
                              ? [...value, session.id]
                              : value.filter((id) => id !== session.id),
                          )
                        }
                      />{' '}
                      {session.title}
                    </label>
                  ))}
                </fieldset>
              )}
              <Button type="submit" disabled={pending || !name.trim() || !hours || !event.data}>
                {t('Save certificate rules', 'حفظ قواعد الشهادة')}
              </Button>
            </form>
          )}
          <div className="dash-panel grid gap-3">
            <h3>{t('Issue certificates', 'إصدار الشهادات')}</h3>
            {templates.loading && <DashboardSkeleton locale={locale} compact />}
            {templates.error && (
              <DashboardFailure status={templates.error} retry={templates.refresh} t={t} />
            )}
            {templates.data && (
              <>
                {!templates.data.items.length && (
                  <p>{t('No certificate rules yet.', 'لم تُضف قواعد للشهادات بعد.')}</p>
                )}
                <label>
                  {t('Certificate template', 'قالب الشهادة')}
                  <select
                    value={templateId}
                    disabled={pending}
                    onChange={(e) => setTemplateId(e.target.value)}
                  >
                    <option value="">{t('Select template', 'اختر قالبًا')}</option>
                    {templates.data.items
                      .filter((item) => item.active)
                      .map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.name}
                        </option>
                      ))}
                  </select>
                </label>
                {canManage && (
                  <Button
                    disabled={pending || !templateId}
                    onClick={() =>
                      void action(async () => {
                        const issued = await dashboardRequest(
                          base + '/certificate-templates/' + templateId + '/issue',
                          certificateIssuedSchema,
                          { body: {} },
                        );
                        certificates.refresh();
                        setCursor('');
                        setPrevious([]);
                        setMessage(
                          issued.queued
                            ? t('Certificates queued: ', 'شهادات في قائمة الإصدار: ') +
                                issued.queued
                            : t(
                                'No eligible participants require new issuance.',
                                'لا يوجد مشاركون مؤهلون يحتاجون إلى إصدار جديد.',
                              ),
                        );
                      })
                    }
                  >
                    {t('Issue eligible certificates', 'إصدار شهادات المؤهلين')}
                  </Button>
                )}
              </>
            )}
          </div>
          <div className="dash-panel">
            <h3>{t('Issued certificates', 'الشهادات الصادرة')}</h3>
            {certificates.loading && <DashboardSkeleton locale={locale} compact />}
            {certificates.error && (
              <DashboardFailure status={certificates.error} retry={certificates.refresh} t={t} />
            )}
            {certificates.data && (
              <>
                {!certificates.data.items.length && (
                  <p>{t('No certificates issued yet.', 'لم تصدر شهادات بعد.')}</p>
                )}
                <ul className="grid gap-3 mt-5">
                  {certificates.data.items.map((item) => (
                    <li key={item.id}>
                      <strong>{item.recipientName}</strong>
                      {' · '}
                      {state(item)}
                      {item.issuedAt && (
                        <>
                          {' · '}
                          <a href={'/' + locale + '/certificates/verify/' + item.verificationId}>
                            {t('Verify', 'تحقق')}
                          </a>
                        </>
                      )}
                      {canManage && item.status !== 'REVOKED' && (
                        <Button
                          variant="ghost"
                          disabled={pending}
                          onClick={() => {
                            setRevoke(item);
                            setReason('');
                          }}
                        >
                          {t('Revoke certificate', 'إلغاء الشهادة')}
                        </Button>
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
                  {certificates.data.nextCursor && (
                    <Button
                      variant="ghost"
                      onClick={() => {
                        setPrevious([...previous, cursor]);
                        setCursor(certificates.data!.nextCursor!);
                      }}
                    >
                      {t('Next', 'التالي')}
                    </Button>
                  )}
                </div>
              </>
            )}
          </div>
        </>
      )}
      <Modal
        open={Boolean(revoke)}
        onOpenChange={(open) => {
          if (!open && !pending) setRevoke(undefined);
        }}
        closeLabel={t('Close dialog', 'إغلاق النافذة')}
        title={t('Revoke certificate', 'إلغاء الشهادة')}
        description={revoke?.recipientName ?? ''}
      >
        <form
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void action(async () => {
              await dashboardRequest(
                'certificates/organizations/' +
                  organization.id +
                  '/certificates/' +
                  revoke!.id +
                  '/revoke',
                certificateRevokedSchema,
                { body: { reason } },
              );
              setRevoke(undefined);
              certificates.refresh();
              setMessage(t('Certificate revoked.', 'تم إلغاء الشهادة.'));
            });
          }}
        >
          <label>
            {t('Revocation reason', 'سبب الإلغاء')}
            <Input
              required
              maxLength={500}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              disabled={pending}
            />
          </label>
          <Button type="submit" disabled={pending || !reason.trim()}>
            {t('Confirm revocation', 'تأكيد الإلغاء')}
          </Button>
          {message && <p role="alert">{message}</p>}
        </form>
      </Modal>
    </section>
  );
}
