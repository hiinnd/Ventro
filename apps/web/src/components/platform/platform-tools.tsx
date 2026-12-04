'use client';
import { approvalLabel } from '../../lib/organizations/approval-label';
import Image from 'next/image';
import { useState } from 'react';
import { z } from 'zod';
import {
  platformListSchemas,
  platformStatisticsSchema,
  reviewStateSchema,
  subscriptionSchema,
  type Locale,
  type PlatformResource,
  approvalStatusSchema,
} from '@ventro/types';
import {
  Badge,
  Button,
  Card,
  FormField,
  Input,
  Modal,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Textarea,
} from '@ventro/ui';
import { BillingPanel } from './billing-panel';
import {
  FoundationSelect,
  copy,
  foundationRequest,
  messageSchema,
  statusLabel,
  useFoundation,
  useFoundationAction,
} from './foundation-client';

type Row = {
  approvalStatus?: z.infer<typeof approvalStatusSchema>;
  approvalVersion?: number;
  approvalReason?: string;
  description?: string;
  website?: string;
  contactEmail?: string;
  members?: { user: { id: string; name: string; email: string; status: string; emailVerifiedAt: string | null } }[];
  startsAt?: string | null;
  endsAt?: string | null;
  timezone?: string;
  venue?: string;
  onlineUrl?: string;
  organization?: {
    name: string;
    approvalStatus: z.infer<typeof approvalStatusSchema>;
    contactEmail: string;
    website: string;
  };
  speakers?: { name: string; title: string }[];
  media?: { digest: string }[];
  sessions?: { title: string; description: string; startsAt: string; endsAt: string }[];
  registrationForm?: { fields: { label: string; type: string; required: boolean }[] } | null;
  id: string;
  name?: string;
  email?: string;
  title?: string;
  subject?: string;
  message?: string;
  response?: string;
  reason?: string;
  reviewNote?: string;
  action?: string;
  slug?: string;
  status?: string;
  state?: string;
  effectivePlan?: string;
  archivedAt?: string | null;
  moderationBlockedAt?: string | null;
  moderationReason?: string;
  actorId?: string | null;
  organizationId?: string | null;
  createdAt: string;
  subscription?: z.infer<typeof subscriptionSchema> | null;
  event?: { title: string; slug: string };
};
type Page = { items: Row[]; total: number; page: number; pageSize: 25 };
const resources: PlatformResource[] = [
  'users',
  'organizations',
  'events',
  'reports',
  'support',
  'subscriptions',
  'audit',
];
const titles: Record<PlatformResource, [string, string]> = {
  users: ['Users', 'المستخدمون'],
  organizations: ['Organizations', 'المؤسسات'],
  events: ['Event moderation', 'مراجعة الفعاليات'],
  reports: ['Reported content', 'البلاغات'],
  support: ['Support requests', 'طلبات الدعم'],
  subscriptions: ['Subscriptions', 'الاشتراكات'],
  audit: ['Audit log', 'سجل التدقيق'],
};

export function PlatformTools({ locale, onChange }: { locale: Locale; onChange?: () => void }) {
  const [resource, setResource] = useState<PlatformResource>('users'),
    [page, setPage] = useState(1),
    [search, setSearch] = useState(''),
    [query, setQuery] = useState(''),
    [filter, setFilter] = useState('ALL');
  const [approvalFilter, setApprovalFilter] = useState('ALL');
  const [decision, setDecision] = useState('REJECT');
  const [confirmed, setConfirmed] = useState(false);
  const [edit, setEdit] = useState<Row>(),
    [reason, setReason] = useState(''),
    [state, setState] = useState('ACTIVE'),
    [plan, setPlan] = useState('PRO'),
    [until, setUntil] = useState('');
  const t = copy(locale),
    action = useFoundationAction(locale),
    stats = useFoundation('platform/statistics', platformStatisticsSchema, locale);
  const schema: z.ZodType<Page> =
    resource === 'subscriptions'
      ? platformListSchemas.organizations
      : platformListSchemas[resource];
  const list = useFoundation(
    'platform/manage/' +
      resource +
      '?page=' +
      page +
      '&q=' +
      encodeURIComponent(query) +
      (filter === 'ALL' ? '' : '&state=' + filter) +
      (['organizations', 'events'].includes(resource) && approvalFilter !== 'ALL'
        ? '&approval=' + approvalFilter
        : ''),
    schema,
    locale,
  );
  const statNames = {
    users: t('Users', 'المستخدمون'),
    activeUsers: t('Active accounts', 'الحسابات النشطة'),
    organizations: t('Active organizations', 'المؤسسات النشطة'),
    publishedEvents: t('Published events', 'الفعاليات المنشورة'),
    registrations: t('Confirmed registrations', 'التسجيلات المؤكدة'),
    checkIns: t('Confirmed check-ins', 'الدخول المؤكد'),
    openReports: t('Open reports', 'البلاغات المفتوحة'),
    openSupport: t('Open support requests', 'طلبات الدعم المفتوحة'),
    grants: t('Recorded grants', 'المنح المسجلة'),
  };
  function open(row: Row) {
    setDecision('REJECT');
    setConfirmed(false);
    setEdit(row);
    setReason(
      resource === 'support'
        ? (row.response ?? '')
        : resource === 'reports'
          ? (row.reviewNote ?? '')
          : '',
    );
    setState(
      resource === 'users'
        ? row.status === 'ACTIVE'
          ? 'DISABLED'
          : 'ACTIVE'
        : resource === 'subscriptions'
          ? (row.subscription?.state ?? 'ACTIVE')
          : (row.state ?? 'OPEN'),
    );
    setPlan(row.subscription?.plan ?? 'FREE');
    setUntil(row.subscription?.endsAt?.slice(0, 10) ?? '');
  }
  return (
    <div className="workspace-stack">
      {stats.state}
      {stats.data && (
        <div className="workspace-org-grid">
          {Object.entries(statNames).map(([key, label]) => (
            <Card className="workspace-org-card" key={key}>
              <h2>{label}</h2>
              <p className="text-2xl font-semibold">{stats.data![key as keyof typeof statNames]}</p>
            </Card>
          ))}
        </div>
      )}
      <Card className="workspace-panel">
        <div className="workspace-panel-heading">
          <h2>{t('Platform management', 'إدارة المنصة')}</h2>
          <p>
            {t(
              'Administrative actions are audited. Platform access does not grant organization membership. Payments remain disabled.',
              'تُسجّل الإجراءات الإدارية في سجل التدقيق. صلاحيات المنصة لا تمنح عضوية المؤسسات. المدفوعات معطّلة.',
            )}
          </p>
        </div>
        <div
          className="flex flex-wrap gap-3"
          role="group"
          aria-label={t('Management sections', 'أقسام الإدارة')}
        >
          {resources.map((item) => (
            <Button
              variant={resource === item ? 'default' : 'outline'}
              key={item}
              aria-pressed={resource === item}
              onClick={() => {
                setResource(item);
                setPage(1);
                setFilter('ALL');
                setQuery('');
                setSearch('');
              }}
            >
              {titles[item][locale === 'ar' ? 1 : 0]}
            </Button>
          ))}
        </div>
        <form
          className="workspace-form my-5"
          onSubmit={(event) => {
            event.preventDefault();
            setPage(1);
            setQuery(search);
          }}
        >
          <FormField label={t('Search', 'بحث')}>
            <Input
              value={search}
              maxLength={120}
              onChange={(event) => setSearch(event.target.value)}
            />
          </FormField>
          <Button variant="outline">{t('Search', 'بحث')}</Button>
        </form>
        {['support', 'reports'].includes(resource) && (
          <div className="flex flex-wrap gap-3 mb-5">
            <Button
              variant="outline"
              onClick={() => {
                setFilter('ALL');
                setPage(1);
              }}
              aria-pressed={filter === 'ALL'}
            >
              {t('All statuses', 'جميع الحالات')}
            </Button>
            {reviewStateSchema.options.map((value) => (
              <Button
                key={value}
                variant="outline"
                aria-pressed={filter === value}
                onClick={() => {
                  setFilter(value);
                  setPage(1);
                }}
              >
                {statusLabel(locale, value)}
              </Button>
            ))}
          </div>
        )}
        {list.state}
        {['organizations', 'events'].includes(resource) && (
          <FoundationSelect
            label={t('Approval status', 'حالة الموافقة')}
            value={approvalFilter}
            options={['ALL', ...approvalStatusSchema.options]}
            locale={locale}
            onChange={(value) => {
              setApprovalFilter(value);
              setPage(1);
            }}
            optionLabel={(value) =>
              value === 'ALL'
                ? t('All requests', 'كل الطلبات')
                : approvalLabel(locale, approvalStatusSchema.parse(value))
            }
          />
        )}
        {action.notice}
        {list.data && (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('Record', 'السجل')}</TableHead>
                  <TableHead>{t('Status / details', 'الحالة / التفاصيل')}</TableHead>
                  <TableHead>{t('Actions', 'الإجراءات')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {list.data.items.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell>
                      <p className="font-semibold break-words">
                        {row.name ?? row.title ?? row.subject ?? row.event?.title ?? row.action}
                      </p>
                      <p className="workspace-muted break-all">{row.email ?? row.slug ?? row.id}</p>
                      <time dateTime={row.createdAt}>
                        {new Date(row.createdAt).toLocaleString(
                          locale === 'ar' ? 'ar-JO' : 'en-JO',
                        )}
                      </time>
                    </TableCell>
                    <TableCell>
                      <div className="grid gap-2 break-words">
                        {row.approvalStatus && (
                          <Badge>{approvalLabel(locale, row.approvalStatus)}</Badge>
                        )}
                        {row.approvalReason && <p>{row.approvalReason}</p>}
                        {(row.status || row.state) && (
                          <span>{statusLabel(locale, row.status ?? row.state!)}</span>
                        )}
                        {resource === 'organizations' && (
                          <Badge>
                            {row.archivedAt ? t('Archived', 'مؤرشفة') : t('Active', 'نشطة')}
                          </Badge>
                        )}
                        {resource === 'events' && (
                          <p>
                            {row.moderationBlockedAt
                              ? t('Blocked by platform', 'موقوفة من المنصة')
                              : t('No moderation block', 'لا يوجد إيقاف بالمراجعة')}
                          </p>
                        )}
                        {resource === 'subscriptions' && (
                          <p>
                            {statusLabel(locale, row.effectivePlan ?? 'FREE')} ·{' '}
                            {statusLabel(locale, row.subscription?.state ?? 'ACTIVE')}
                          </p>
                        )}
                        {resource === 'subscriptions' && row.subscription?.endsAt && (
                          <p>
                            {t('Recorded expiry: ', 'الانتهاء المسجّل: ')}
                            {new Date(row.subscription.endsAt).toLocaleString(
                              locale === 'ar' ? 'ar-JO' : 'en-JO',
                            )}
                          </p>
                        )}
                        {(row.message || row.reason || row.moderationReason) && (
                          <p>{row.message ?? row.reason ?? row.moderationReason}</p>
                        )}
                        {(row.response || row.reviewNote) && (
                          <p>
                            {t('Response: ', 'الرد: ')}
                            {row.response ?? row.reviewNote}
                          </p>
                        )}
                        {resource === 'reports' && row.event && (
                          <a
                            className="ui-focus underline"
                            href={'/' + locale + '/events/' + row.event.slug}
                          >
                            {t('View event', 'عرض الفعالية')}
                          </a>
                        )}
                        {resource === 'audit' && (
                          <>
                            <p>
                              {t('Actor: ', 'المنفّذ: ')}
                              {row.actorId ?? t('System', 'النظام')}
                            </p>
                            <p>
                              {t('Organization: ', 'المؤسسة: ')}
                              {row.organizationId ?? '—'}
                            </p>
                          </>
                        )}
                      </div>
                    </TableCell>
                    <TableCell>
                      {resource !== 'audit' && (
                        <Button variant="outline" onClick={() => open(row)}>
                          {resource === 'subscriptions'
                            ? t('Manage access', 'إدارة الوصول')
                            : t('Review', 'مراجعة')}
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {list.data.items.length === 0 && (
              <p className="my-5">{t('No matching records.', 'لا توجد سجلات مطابقة.')}</p>
            )}
            <div className="flex flex-wrap items-center gap-3 mt-5">
              <Button variant="outline" disabled={page === 1} onClick={() => setPage(page - 1)}>
                {t('Previous page', 'الصفحة السابقة')}
              </Button>
              <span>
                {page} / {Math.max(1, Math.ceil(list.data.total / 25))}
              </span>
              <Button
                variant="outline"
                disabled={page * 25 >= list.data.total}
                onClick={() => setPage(page + 1)}
              >
                {t('Next page', 'الصفحة التالية')}
              </Button>
              <Button
                variant="outline"
                onClick={() => {
                  list.refresh();
                  stats.refresh();
                  onChange?.();
                }}
              >
                {t('Refresh', 'تحديث')}
              </Button>
            </div>
          </>
        )}
      </Card>
      <Modal
        open={Boolean(edit)}
        onOpenChange={(open) => {
          if (!open && !action.pending) setEdit(undefined);
        }}
        title={titles[resource][locale === 'ar' ? 1 : 0]}
        description={t(
          'Review the record and provide a reason. Existing records are preserved.',
          'راجع السجل واكتب السبب. تُحفظ السجلات الحالية.',
        )}
        closeLabel={t('Close dialog', 'إغلاق النافذة')}
      >
        {edit && (
          <div className="workspace-stack">
            {resource === 'subscriptions' && (
              <BillingPanel key={edit.id} organizationId={edit.id} locale={locale} platform />
            )}
            {action.notice}
            {['organizations', 'events'].includes(resource) && (
              <div className="workspace-stack">
                <h3>{edit.name ?? edit.title}</h3>
                {resource === 'events' && Boolean(edit.media?.length) && (
                  <Image
                    src={'/api/platform/events/' + edit.id + '/cover'}
                    width={640}
                    height={360}
                    unoptimized
                    alt={t('Submitted event cover', 'غلاف الفعالية المقدّم للمراجعة')}
                  />
                )}
                <p className="whitespace-pre-wrap break-words">{edit.description}</p>
                <p>{edit.contactEmail ?? edit.organization?.contactEmail}</p>
                {edit.members?.map(({ user }) => <p key={user.id}>{t('Owner: ', 'المالك: ')}{user.name} — {user.email} · {user.emailVerifiedAt ? t('Email confirmed', 'البريد مؤكّد') : t('Email unconfirmed', 'البريد غير مؤكّد')} · {statusLabel(locale, user.status)}</p>)}
                <p className="break-all">{edit.website ?? edit.organization?.website}</p>
                {edit.organization && (
                  <p>
                    {edit.organization.name} ·{' '}
                    {approvalLabel(locale, edit.organization.approvalStatus)}
                  </p>
                )}
                {edit.startsAt && (
                  <p>
                    {new Date(edit.startsAt).toLocaleString(locale === 'ar' ? 'ar-JO' : 'en-JO', {
                      timeZone: edit.timezone,
                    })}{' '}
                    —{' '}
                    {edit.endsAt &&
                      new Date(edit.endsAt).toLocaleString(locale === 'ar' ? 'ar-JO' : 'en-JO', {
                        timeZone: edit.timezone,
                      })}{' '}
                    ({edit.timezone})
                  </p>
                )}
                <p className="break-all">{edit.venue || edit.onlineUrl}</p>
                {edit.speakers?.map((speaker, index) => (
                  <p key={index}>
                    {speaker.name} · {speaker.title}
                  </p>
                ))}
                {edit.sessions?.map((session, index) => (
                  <p key={index}>
                    {session.title} — {session.description}
                  </p>
                ))}
                {edit.registrationForm?.fields.map((field, index) => (
                  <p key={index}>
                    {field.label}
                    {field.required ? ' *' : ''}
                  </p>
                ))}
                {edit.approvalStatus === 'PENDING' && (
                  <form
                    className="workspace-form"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void action.run(async () => {
                        await foundationRequest(
                          'platform/' + resource + '/' + edit.id + '/approval',
                          z.object({ approvalStatus: approvalStatusSchema }),
                          'PATCH',
                          {
                            decision,
                            version: edit.approvalVersion,
                            reason,
                            confirmed,
                          },
                        );
                        setEdit(undefined);
                        list.refresh();
                        stats.refresh();
                        onChange?.();
                      });
                    }}
                  >
                    <FoundationSelect
                      label={t('Review decision', 'قرار المراجعة')}
                      value={decision}
                      onChange={setDecision}
                      locale={locale}
                      options={['REJECT', 'APPROVE']}
                      disabled={action.pending}
                      optionLabel={(value) =>
                        value === 'REJECT'
                          ? t('Request corrections', 'طلب تعديلات')
                          : t('Approve request', 'الموافقة على الطلب')
                      }
                    />
                    <FormField label={t('Review reason', 'سبب القرار')} required>
                      <Textarea
                        required
                        minLength={5}
                        maxLength={500}
                        value={reason}
                        onChange={(event) => setReason(event.target.value)}
                      />
                    </FormField>
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        required
                        checked={confirmed}
                        onChange={(event) => setConfirmed(event.target.checked)}
                      />
                      {t(
                        'I checked the organization identity and submitted details.',
                        'راجعت هوية المؤسسة والتفاصيل المقدّمة.',
                      )}
                    </label>
                    <Button disabled={action.pending || !confirmed}>
                      {t('Confirm review decision', 'تأكيد قرار المراجعة')}
                    </Button>
                  </form>
                )}
              </div>
            )}
            <form
              className="workspace-form"
              onSubmit={(event) => {
                event.preventDefault();
                void action.run(async () => {
                  let path = 'platform/' + resource + '/' + edit.id;
                  let body: object;
                  if (resource === 'users') {
                    path += '/status';
                    body = { status: state, reason };
                  } else if (resource === 'organizations') {
                    path += '/status';
                    body = { archived: !edit.archivedAt, reason };
                  } else if (resource === 'events') {
                    path += '/moderation';
                    body = { blocked: !edit.moderationBlockedAt, reason };
                  } else if (resource === 'subscriptions')
                    body = {
                      plan,
                      state,
                      reason,
                      revision: edit.subscription?.revision ?? 0,
                      ...(plan !== 'FREE' && until ? { endsAt: until + 'T23:59:59.000Z' } : {}),
                    };
                  else if (resource === 'support') body = { state, response: reason };
                  else body = { state, reviewNote: reason };
                  await foundationRequest(path, messageSchema, 'PATCH', body);
                  setEdit(undefined);
                  list.refresh();
                  stats.refresh();
                  onChange?.();
                });
              }}
            >
              {['users', 'support', 'reports', 'subscriptions'].includes(resource) && (
                <FoundationSelect
                  label={t('Status', 'الحالة')}
                  value={state}
                  options={
                    resource === 'users'
                      ? ['ACTIVE', 'DISABLED']
                      : resource === 'subscriptions'
                        ? plan === 'FREE'
                          ? ['ACTIVE']
                          : ['ACTIVE', 'TRIALING', 'PAST_DUE', 'CANCELLED', 'EXPIRED']
                        : reviewStateSchema.options
                  }
                  onChange={setState}
                  locale={locale}
                  disabled={action.pending}
                />
              )}
              {resource === 'subscriptions' && (
                <>
                  <FoundationSelect
                    label={t('Manual grant plan', 'خطة المنحة اليدوية')}
                    value={plan}
                    options={['FREE', 'PRO', 'BUSINESS']}
                    onChange={(value) => {
                      setPlan(value);
                      if (value === 'FREE') setState('ACTIVE');
                    }}
                    locale={locale}
                    disabled={action.pending}
                  />
                  {plan !== 'FREE' && (
                    <FormField
                      label={t(
                        'Expiry date (23:59 UTC, maximum 366 days)',
                        'تاريخ الانتهاء (23:59 UTC، بحد أقصى 366 يومًا)',
                      )}
                      required
                    >
                      <Input
                        type="date"
                        required
                        value={until}
                        onChange={(event) => setUntil(event.target.value)}
                      />
                    </FormField>
                  )}
                </>
              )}
              {resource === 'organizations' && (
                <p>
                  {edit.archivedAt
                    ? t('Restore this organization.', 'استعادة هذه المؤسسة.')
                    : t(
                        'Archive this organization and suspend workspace access.',
                        'أرشفة هذه المؤسسة وإيقاف الوصول إلى مساحة عملها.',
                      )}
                </p>
              )}
              {resource === 'events' && (
                <p>
                  {edit.moderationBlockedAt
                    ? t(
                        'Remove the moderation block. The organizer must publish again.',
                        'إزالة إيقاف المراجعة. يلزم أن ينشر المنظّم الفعالية مجددًا.',
                      )
                    : t(
                        'Unpublish and block organizer republishing until review is cleared.',
                        'إلغاء النشر ومنع المنظّم من إعادة النشر حتى رفع الإيقاف.',
                      )}
                </p>
              )}
              <FormField
                label={
                  ['support', 'reports'].includes(resource)
                    ? t('Review response', 'رد المراجعة')
                    : t('Reason', 'السبب')
                }
                required
              >
                <Textarea
                  value={reason}
                  minLength={5}
                  maxLength={resource === 'support' ? 4000 : resource === 'reports' ? 1000 : 500}
                  required
                  onChange={(event) => setReason(event.target.value)}
                />
              </FormField>
              <Button disabled={action.pending}>{t('Save change', 'حفظ التغيير')}</Button>
            </form>
          </div>
        )}
      </Modal>
    </div>
  );
}
