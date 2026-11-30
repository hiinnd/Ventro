'use client';
import { useState } from 'react';
import { analyticsSchema, eventListSchema, type Locale, type Organization } from '@ventro/types';
import {
  Button,
  Card,
  FormField,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@ventro/ui';
import { text } from '../../lib/marketing/site';
import { DashboardBarChart } from './chart';
import { DashboardFailure, DashboardPagination, DashboardSkeleton, useDashboardData } from './data';
import { DashboardIcon } from './icons';

export function EventAnalytics({
  locale,
  organization,
}: {
  locale: Locale;
  organization: Organization;
}) {
  const t = (en: string, ar: string) => text(locale, en, ar);
  const [range, setRange] = useState('30'),
    [eventId, setEventId] = useState('ALL'),
    [page, setPage] = useState(1);
  const events = useDashboardData(
    'organizations/' + organization.id + '/events',
    eventListSchema,
    undefined,
    true,
  );
  const query = new URLSearchParams({ range, page: String(page) });
  if (eventId !== 'ALL') query.set('eventId', eventId);
  const data = useDashboardData(
    'organizations/' + organization.id + '/dashboard/analytics?' + query,
    analyticsSchema,
  );
  const format = new Intl.NumberFormat(locale === 'ar' ? 'ar-EG' : 'en-US');
  const percent = (value: number | null) =>
    value === null
      ? t('Not applicable', 'لا ينطبق')
      : new Intl.NumberFormat(locale === 'ar' ? 'ar-EG' : 'en-US', {
          style: 'percent',
          maximumFractionDigits: 2,
        }).format(value / 100);
  const metrics = data.data?.metrics;
  const status = (value: string) =>
    ({
      DRAFT: t('Draft', 'مسودة'),
      PUBLISHED: t('Published', 'منشورة'),
      UNPUBLISHED: t('Unpublished', 'غير منشورة'),
      CANCELLED: t('Cancelled', 'ملغاة'),
    })[value] ?? '';
  const cards = metrics
    ? [
        {
          label: t('Confirmed registrations', 'التسجيلات المؤكدة'),
          value: format.format(metrics.registrations),
          detail: t(
            'Registration cohort in the selected period',
            'تسجيلات مؤكدة أُنشئت خلال الفترة المختارة',
          ),
          icon: 'registrations' as const,
        },
        {
          label: t('Verified attendance', 'الحضور الموثّق'),
          value: format.format(metrics.verifiedAttendance),
          detail: t(
            'Event or session scan, counted once per registration',
            'مسح للفعالية أو الجلسة، مرة واحدة لكل تسجيل',
          ),
          icon: 'attendees' as const,
        },
        {
          label: t('Attendance percentage', 'نسبة الحضور'),
          value: percent(metrics.attendanceRate),
          detail: t(
            'Verified attendance / confirmed registration cohort',
            'الحضور الموثق / التسجيلات المؤكدة في الفترة',
          ),
          icon: 'attendees' as const,
        },
        {
          label: t('Current capacity utilization', 'إشغال السعة الحالي'),
          value: percent(metrics.capacityUtilization),
          detail: t(
            'All-time confirmed places / limited capacity',
            'كل المقاعد المؤكدة / السعة المحددة، دون قيد الفترة',
          ),
          icon: 'events' as const,
        },
        {
          label: t('Poll participants', 'المشاركون في الاستطلاعات'),
          value: format.format(metrics.pollParticipants),
          detail: t(
            'One account per event, across live or closed polls',
            'الحساب مرة لكل فعالية، في الاستطلاعات المباشرة أو المغلقة',
          ),
          icon: 'polls' as const,
        },
        {
          label: t('Poll participation percentage', 'نسبة المشاركة بالاستطلاعات'),
          value: percent(metrics.pollParticipationRate),
          detail: t(
            'Voters / eligible accounts in events with a poll',
            'المصوّتون / الحسابات المؤهلة بفعاليات لديها استطلاع',
          ),
          icon: 'polls' as const,
        },
        {
          label: t('Valid certificates issued', 'الشهادات الصالحة الصادرة'),
          value: format.format(metrics.certificates),
          detail: t(
            'Current valid awards for the registration cohort',
            'الشهادات الصالحة حاليًا لأصحاب التسجيلات ضمن الفترة',
          ),
          icon: 'certificates' as const,
        },
        {
          label: t('Organization events', 'فعاليات المؤسسة'),
          value: format.format(metrics.events),
          detail: t(
            'Current event count, all statuses and dates',
            'العدد الحالي بكل الحالات والتواريخ',
          ),
          icon: 'events' as const,
        },
      ]
    : [];
  return (
    <div className="dash-content-stack">
      <Card className="dash-panel">
        <div className="dash-panel-heading">
          <div>
            <h2>{t('Event analytics', 'تحليلات الفعاليات')}</h2>
            <p>
              {t(
                'Actual registrations, staff-recorded attendance and event engagement.',
                'تسجيلات فعلية وحضور يسجله الطاقم ومشاركة في الفعاليات.',
              )}
            </p>
          </div>
          <Button variant="outline" size="sm" disabled={data.loading} onClick={data.refresh}>
            {t('Refresh analytics', 'تحديث التحليلات')}
          </Button>
        </div>
        <div className="dash-chart-inner">
          <div className="flex flex-wrap gap-3">
            <Select
              value={range}
              onValueChange={(value) => {
                setRange(value);
                setPage(1);
              }}
            >
              <FormField label={t('Analytics period', 'فترة التحليلات')}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
              </FormField>
              <SelectContent>
                {['7', '30', '90'].map((value) => (
                  <SelectItem key={value} value={value}>
                    {t(
                      'Last ' + value + ' days',
                      'آخر ' + format.format(Number(value)) + (value === '7' ? ' أيام' : ' يومًا'),
                    )}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select
              value={eventId}
              onValueChange={(value) => {
                setEventId(value);
                setPage(1);
              }}
            >
              <FormField label={t('Analytics event', 'فعالية التحليلات')}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
              </FormField>
              <SelectContent>
                <SelectItem value="ALL">{t('All events', 'جميع الفعاليات')}</SelectItem>
                {events.data?.items.map((event) => (
                  <SelectItem key={event.id} value={event.id}>
                    {event.title}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {events.error && <DashboardFailure status={events.error} retry={events.refresh} t={t} />}
          <p className="dash-small-muted">
            {t(
              'Period metrics follow currently confirmed registrations created within the selected calendar days. Capacity and event counts are current snapshots across all dates.',
              'مؤشرات الفترة تتبع التسجيلات المؤكدة حاليًا التي أُنشئت خلال الأيام المختارة. السعة وعدد الفعاليات يعكسان الحالة الحالية بكل التواريخ.',
            )}
          </p>
          {data.data && (
            <p className="dash-small-muted">
              {t('Time zone: ', 'المنطقة الزمنية: ')}
              {data.data.timezone} · {t('Updated ', 'حُدّثت في ')}
              <time dateTime={data.data.generatedAt}>
                {new Intl.DateTimeFormat(locale, {
                  dateStyle: 'medium',
                  timeStyle: 'short',
                  timeZone: data.data.timezone,
                }).format(new Date(data.data.generatedAt))}
              </time>
            </p>
          )}
        </div>
      </Card>
      {data.loading && <DashboardSkeleton locale={locale} />}
      {data.error && <DashboardFailure status={data.error} retry={data.refresh} t={t} />}
      {data.data && metrics && (
        <>
          <section className="dash-metric-grid" aria-label={t('Event metrics', 'مؤشرات الفعاليات')}>
            {cards.map((card) => (
              <Card key={card.label} className="dash-metric-card">
                <div className="dash-metric-top">
                  <span>{card.label}</span>
                  <span className="dash-metric-icon">
                    <DashboardIcon name={card.icon} className="size-4" />
                  </span>
                </div>
                <strong className="dash-metric-value">{card.value}</strong>
                <p>{card.detail}</p>
              </Card>
            ))}
          </section>
          <section className="dash-chart-grid-layout">
            {(['registrations', 'checkins'] as const).map((kind) => (
              <Card className="dash-panel" key={kind}>
                <div className="dash-panel-heading">
                  <div>
                    <h2>
                      {kind === 'registrations'
                        ? t('Registration trends', 'اتجاهات التسجيل')
                        : t('Event check-in trends', 'اتجاهات تسجيل حضور الفعالية')}
                    </h2>
                    <p>
                      {t('Calendar days in ', 'أيام التقويم حسب ')}
                      {data.data!.timezone}
                    </p>
                  </div>
                </div>
                <div className="dash-chart-inner">
                  <DashboardBarChart
                    locale={locale}
                    title={
                      kind === 'registrations'
                        ? t('Confirmed registrations by day', 'التسجيلات المؤكدة حسب اليوم')
                        : t('Event check-ins by day', 'تسجيل حضور الفعالية حسب اليوم')
                    }
                    description={t(
                      'Persisted records for the selected registration cohort. Session scans do not add extra event check-ins.',
                      'سجلات محفوظة لأصحاب التسجيلات ضمن الفترة. مسح الجلسة لا يضيف تسجيل حضور فعالية آخر.',
                    )}
                    points={data.data!.timeline.map((day) => ({
                      label: new Intl.DateTimeFormat(locale, {
                        month: 'short',
                        day: 'numeric',
                        timeZone: 'UTC',
                      }).format(new Date(day.date + 'T12:00:00Z')),
                      value: day[kind],
                    }))}
                  />
                </div>
              </Card>
            ))}
          </section>
          <Card className="dash-panel">
            <div className="dash-panel-heading">
              <h2>{t('Registration and engagement totals', 'إجماليات التسجيل والمشاركة')}</h2>
            </div>
            <div className="dash-chart-inner dash-small-muted">
              <p>
                {t('Submitted registrations: ', 'التسجيلات المقدّمة: ')}
                {format.format(metrics.totalRegistrations)} ·{' '}
                {t('Cancelled registrations: ', 'التسجيلات الملغاة: ')}
                {format.format(metrics.cancelledRegistrations)}
              </p>
              <p>
                {t('Event check-ins: ', 'تسجيلات حضور الفعالية: ')}
                {format.format(metrics.checkedIn)} ·{' '}
                {t('Session attendance records: ', 'سجلات حضور الجلسات: ')}
                {format.format(metrics.sessionAttendance)}
              </p>
              <p>
                {t('Poll selections: ', 'اختيارات التصويت: ')}
                {format.format(metrics.pollVotes)} ·{' '}
                {t('Eligible poll registrations: ', 'التسجيلات المؤهلة للتصويت: ')}
                {format.format(metrics.eligiblePollParticipants)} ·{' '}
                {t('Audience questions: ', 'أسئلة الجمهور: ')}
                {format.format(metrics.questions)}
              </p>
              <p>
                {t(
                  'Current confirmed places in limited events: ',
                  'المقاعد المؤكدة الحالية في الفعاليات محددة السعة: ',
                )}
                {format.format(metrics.occupiedCapacity)} / {format.format(metrics.capacity)}
              </p>
              <p>
                {t('Current event statuses: ', 'حالات الفعاليات الحالية: ')}
                {[
                  ['PUBLISHED', metrics.publishedEvents],
                  ['DRAFT', metrics.draftEvents],
                  ['UNPUBLISHED', metrics.unpublishedEvents],
                  ['CANCELLED', metrics.cancelledEvents],
                ]
                  .map(
                    ([value, count]) => status(String(value)) + ': ' + format.format(Number(count)),
                  )
                  .join(' · ')}
              </p>
            </div>
          </Card>
          <Card className="dash-panel">
            <div className="dash-panel-heading">
              <div>
                <h2>{t('Events comparison', 'مقارنة الفعاليات')}</h2>
                <p>
                  {t(
                    'Registration-period metrics with current capacity.',
                    'مؤشرات فترة التسجيل مع السعة الحالية.',
                  )}
                </p>
              </div>
            </div>
            <div
              className="dash-table-region ui-focus"
              role="region"
              aria-label={t('Events comparison', 'مقارنة الفعاليات')}
              tabIndex={0}
            >
              <Table>
                <caption className="sr-only">{t('Events comparison', 'مقارنة الفعاليات')}</caption>
                <TableHeader>
                  <TableRow>
                    {[
                      t('Event', 'الفعالية'),
                      t('Confirmed registrations', 'التسجيلات المؤكدة'),
                      t('Verified attendance', 'الحضور الموثّق'),
                      t('Certificates', 'الشهادات'),
                      t('Current capacity utilization', 'إشغال السعة الحالي'),
                    ].map((label) => (
                      <TableHead key={label}>{label}</TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.data.comparisons.map((event) => (
                    <TableRow key={event.id}>
                      <TableCell>
                        {event.title}
                        <p className="dash-small-muted">{status(event.status)}</p>
                      </TableCell>
                      <TableCell>{format.format(event.registrations)}</TableCell>
                      <TableCell>{format.format(event.verifiedAttendance)}</TableCell>
                      <TableCell>{format.format(event.certificates)}</TableCell>
                      <TableCell>
                        {percent(event.capacityUtilization)}
                        {event.capacity !== null && (
                          <p className="dash-small-muted">
                            {format.format(event.occupiedCapacity)} /{' '}
                            {format.format(event.capacity)}
                          </p>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              {!data.data.comparisons.length && (
                <p>{t('No events in this selection.', 'لا توجد فعاليات ضمن هذا الاختيار.')}</p>
              )}
            </div>
            <DashboardPagination page={page} total={data.data.total} onChange={setPage} t={t} />
          </Card>
        </>
      )}
    </div>
  );
}
