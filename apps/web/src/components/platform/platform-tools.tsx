'use client';
import { useState } from 'react';
import { z } from 'zod';
import {
  platformListSchemas,
  platformStatisticsSchema,
  reviewStateSchema,
  subscriptionSchema,
  type Locale,
  type PlatformResource,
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
      (filter === 'ALL' ? '' : '&state=' + filter),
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
