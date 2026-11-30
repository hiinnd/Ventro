import { NotFoundException } from '@nestjs/common';
import { analyticsSchema } from '@ventro/types';
import { Prisma } from '../generated/prisma/client';
import { validCertificate } from '../certificates/eligibility';
import type { AnalyticsQuery } from './dashboard.dto';

// Current confirmed registrations form a calendar-window cohort. Verified event
// or session attendance, votes and awards must belong to that cohort. Capacity
// and organization event statuses are explicitly current, all-time snapshots.
export async function readAnalytics(
  tx: Prisma.TransactionClient,
  organizationId: string,
  query: AnalyticsQuery,
) {
  const { timezone } = await tx.organization.findUniqueOrThrow({
    where: { id: organizationId },
    select: { timezone: true },
  });
  if (
    query.eventId &&
    !(await tx.event.findFirst({
      where: { id: query.eventId, organizationId },
      select: { id: true },
    }))
  )
    throw new NotFoundException('Event unavailable');
  const now = new Date();
  const [row] = await tx.$queryRaw<Array<{ data: unknown }>>(Prisma.sql`
    WITH bounds AS (
      SELECT ((((${now}::timestamptz AT TIME ZONE ${timezone})::date - (${Number(query.range)}::int - 1))::timestamp) AT TIME ZONE ${timezone}) AS start,
        (${now}::timestamptz AT TIME ZONE ${timezone})::date AS today
    ), events AS MATERIALIZED (
      SELECT e."id", e."title", e."status", e."capacity", e."startsAt" FROM "Event" e WHERE e."organizationId"=${organizationId}::uuid
        AND ${query.eventId ? Prisma.sql`e.id=${query.eventId}::uuid` : Prisma.sql`true`}
    ), submitted AS MATERIALIZED (
      SELECT r.* FROM "Registration" r JOIN events e ON e.id=r."eventId" CROSS JOIN bounds b
      WHERE r."createdAt">=b.start AND r."createdAt"<=${now}
    ), cohort AS MATERIALIZED (
      SELECT r.id, r."eventId", r."userId", r."createdAt", k.id AS "ticketId",
        k.id IS NOT NULL AND k."revokedAt" IS NULL AS "validTicket",
        u.id IS NOT NULL AND u.status='ACTIVE' AND u."emailVerifiedAt" IS NOT NULL AS "eligibleVoter",
        EXISTS (SELECT 1 FROM "CheckIn" ci WHERE ci."ticketId"=k.id AND ci."eventId"=r."eventId"
          AND ci."createdAt">=r."createdAt" AND ci."createdAt"<=${now}) AND k."revokedAt" IS NULL AS "eventCheckedIn",
        (EXISTS (SELECT 1 FROM "CheckIn" ci WHERE ci."ticketId"=k.id AND ci."eventId"=r."eventId"
          AND ci."createdAt">=r."createdAt" AND ci."createdAt"<=${now})
        OR EXISTS (SELECT 1 FROM "SessionAttendance" sa JOIN "EventSession" s ON s.id=sa."sessionId"
          WHERE sa."ticketId"=k.id AND s."eventId"=r."eventId" AND sa."createdAt">=r."createdAt" AND sa."createdAt"<=${now}))
          AND k."revokedAt" IS NULL AS attended,
        EXISTS (SELECT 1 FROM "Poll" p WHERE p."eventId"=r."eventId" AND p.status IN ('LIVE','CLOSED')) AS "hasPoll"
      FROM submitted r JOIN events e ON e.id=r."eventId" LEFT JOIN "Ticket" k ON k."registrationId"=r.id
        LEFT JOIN "User" u ON u.id=r."userId"
      WHERE r.status='CONFIRMED' AND e.status<>'CANCELLED'
    ), votes AS MATERIALIZED (
      SELECT v.id, r."eventId", v."userId" FROM "PollVote" v JOIN "Poll" p ON p.id=v."pollId" JOIN "PollOption" po ON po.id=v."optionId" AND po."pollId"=p.id
        JOIN cohort r ON r."eventId"=p."eventId" AND r."userId"=v."userId" CROSS JOIN bounds b
      WHERE r."validTicket" AND r."eligibleVoter" AND p.status IN ('LIVE','CLOSED')
        AND v."createdAt">=r."createdAt" AND v."createdAt">=b.start AND v."createdAt"<=${now}
    ), certificates AS MATERIALIZED (
      SELECT c.id, c."eventId" FROM "Certificate" c JOIN cohort r ON r.id=c."registrationId"
      WHERE c."organizationId"=${organizationId}::uuid AND c."issuedAt"<=${now} AND ${validCertificate()}
    ), enrollment AS MATERIALIZED (
      SELECT r."eventId", count(*)::int AS count FROM "Registration" r JOIN events e ON e.id=r."eventId"
      WHERE r.status='CONFIRMED' AND e.status<>'CANCELLED' AND r."createdAt"<=${now} GROUP BY r."eventId"
    ), capacity AS (
      SELECT COALESCE(sum(e.capacity),0) AS total, COALESCE(sum(n.count),0) AS occupied
      FROM events e LEFT JOIN enrollment n ON n."eventId"=e.id WHERE e.status<>'CANCELLED' AND e.capacity IS NOT NULL AND e.capacity>0
    ), registration_days AS (
      SELECT (r."createdAt" AT TIME ZONE ${timezone})::date AS day, count(*)::int AS count FROM cohort r GROUP BY 1
    ), checkin_days AS (
      SELECT (ci."createdAt" AT TIME ZONE ${timezone})::date AS day, count(*)::int AS count
      FROM "CheckIn" ci JOIN cohort r ON r."ticketId"=ci."ticketId" AND r."eventId"=ci."eventId"
      WHERE r."validTicket" AND ci."createdAt">=r."createdAt" AND ci."createdAt"<=${now} GROUP BY 1
    )
    SELECT jsonb_build_object(
      'startsAt', to_char(b.start AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'metrics', jsonb_build_object(
        'registrations', (SELECT count(*)::int FROM cohort),
        'totalRegistrations', (SELECT count(*)::int FROM submitted),
        'cancelledRegistrations', (SELECT count(*)::int FROM submitted WHERE status='CANCELLED'),
        'checkedIn', (SELECT count(*)::int FROM cohort WHERE "eventCheckedIn"),
        'verifiedAttendance', (SELECT count(*)::int FROM cohort WHERE attended),
        'attendanceRate', COALESCE((SELECT round(100.0*count(*) FILTER (WHERE attended)/NULLIF(count(*),0),2) FROM cohort),0),
        'sessionAttendance', (SELECT count(*)::int FROM "SessionAttendance" sa JOIN "EventSession" s ON s.id=sa."sessionId"
          JOIN cohort r ON r."ticketId"=sa."ticketId" AND r."eventId"=s."eventId"
          WHERE r."validTicket" AND sa."createdAt">=r."createdAt" AND sa."createdAt"<=${now}),
        'pollVotes', (SELECT count(*)::int FROM votes),
        'pollParticipants', (SELECT count(*)::int FROM (SELECT DISTINCT "eventId", "userId" FROM votes) v),
        'eligiblePollParticipants', (SELECT count(*)::int FROM cohort WHERE "validTicket" AND "eligibleVoter" AND "hasPoll"),
        'pollParticipationRate', COALESCE(round(100.0*(SELECT count(*) FROM (SELECT DISTINCT "eventId", "userId" FROM votes) v)
          / NULLIF((SELECT count(*) FROM cohort WHERE "validTicket" AND "eligibleVoter" AND "hasPoll"),0),2),0),
        'questions', (SELECT count(*)::int FROM "Question" q JOIN cohort r ON r."eventId"=q."eventId" AND r."userId"=q."userId"
          WHERE r."validTicket" AND r."eligibleVoter" AND q."createdAt">=r."createdAt" AND q."createdAt"<=${now}),
        'certificates', (SELECT count(*)::int FROM certificates),
        'capacity', cap.total, 'occupiedCapacity', cap.occupied,
        'capacityUtilization', round(100.0*cap.occupied/NULLIF(cap.total,0),2),
        'events', (SELECT count(*)::int FROM events),
        'publishedEvents', (SELECT count(*)::int FROM events WHERE status='PUBLISHED'),
        'draftEvents', (SELECT count(*)::int FROM events WHERE status='DRAFT'),
        'unpublishedEvents', (SELECT count(*)::int FROM events WHERE status='UNPUBLISHED'),
        'cancelledEvents', (SELECT count(*)::int FROM events WHERE status='CANCELLED')
      ),
      'timeline', (SELECT COALESCE(jsonb_agg(jsonb_build_object('date',d.day::date::text,'registrations',COALESCE(r.count,0),'checkins',COALESCE(c.count,0)) ORDER BY d.day),'[]'::jsonb)
        FROM generate_series((b.start AT TIME ZONE ${timezone})::date::timestamp,b.today::timestamp,interval '1 day') d(day)
        LEFT JOIN registration_days r ON r.day=d.day::date LEFT JOIN checkin_days c ON c.day=d.day::date),
      'comparisons', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
        'id',e.id,'title',e.title,'status',e.status,
        'registrations',(SELECT count(*)::int FROM cohort r WHERE r."eventId"=e.id),
        'checkIns',(SELECT count(*)::int FROM cohort r WHERE r."eventId"=e.id AND "eventCheckedIn"),
        'verifiedAttendance',(SELECT count(*)::int FROM cohort r WHERE r."eventId"=e.id AND attended),
        'certificates',(SELECT count(*)::int FROM certificates c WHERE c."eventId"=e.id),
        'capacity',e.capacity,'occupiedCapacity',COALESCE(n.count,0),
        'capacityUtilization',round(100.0*COALESCE(n.count,0)/NULLIF(e.capacity,0),2)
      ) ORDER BY e."startsAt" DESC NULLS LAST,e.id),'[]'::jsonb)
        FROM (SELECT * FROM events ORDER BY "startsAt" DESC NULLS LAST,id LIMIT 25 OFFSET ${(query.page - 1) * 25}) e
        LEFT JOIN enrollment n ON n."eventId"=e.id),
      'total',(SELECT count(*)::int FROM events)
    ) AS data FROM bounds b CROSS JOIN capacity cap
  `);
  return analyticsSchema.parse({
    ...(row!.data as object),
    organizationId,
    eventId: query.eventId ?? null,
    timezone,
    generatedAt: now.toISOString(),
    range: query.range,
    page: query.page,
    pageSize: 25,
  });
}
