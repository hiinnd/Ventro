import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import PDFDocument from 'pdfkit';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { toBuffer } from 'qrcode';
import sharp from 'sharp';
import { pdfParagraph } from '../common/pdf-text';
import type { AuthContext } from '../auth/auth.service';
import { AuditService, type AuditContext } from '../auth/audit.service';
import { tokenHash } from '../auth/crypto';
import { PrismaService } from '../database/prisma.service';
import { OrganizationService } from '../organizations/organization.service';
import { approvedPublicationWhere } from '../organizations/approval.policy';
import type { ScanTicketDto } from './ticketing.dto';

@Injectable()
export class TicketingService {
  constructor(
    private readonly db: PrismaService,
    private readonly organizations: OrganizationService,
    private readonly audit: AuditService,
  ) {}

  private ticketView(ticket: {
    id: string;
    credential: string;
    revokedAt: Date | null;
    registration: {
      attendeeName: string;
      event: {
        title: string;
        slug: string;
        startsAt: Date | null;
        timezone: string;
        venue: string;
        onlineUrl: string;
        locationType: 'VENUE' | 'ONLINE';
      };
    };
  }) {
    return {
      id: ticket.id,
      credential: ticket.credential,
      revokedAt: ticket.revokedAt?.toISOString() ?? null,
      attendeeName: ticket.registration.attendeeName,
      event: {
        ...ticket.registration.event,
        startsAt: ticket.registration.event.startsAt?.toISOString() ?? null,
      },
    };
  }
  private async findGuestTicket(ticketId: string, token: string) {
    const ticket = await this.db.ticket.findFirst({
      where: {
        id: ticketId,
        guestAccessHash: tokenHash(token),
        guestAccessExpiresAt: { gt: new Date() },
        revokedAt: null,
        registration: {
          userId: null,
          status: 'CONFIRMED',
          event: { organization: { archivedAt: null } },
        },
      },
      include: { registration: { include: { event: true } } },
    });
    if (!ticket) throw new NotFoundException('Ticket link is invalid or expired');
    return ticket;
  }
  async guest(ticketId: string, token: string) {
    return this.ticketView(await this.findGuestTicket(ticketId, token));
  }
  async guestPdf(ticketId: string, token: string) {
    return this.pdf(await this.findGuestTicket(ticketId, token));
  }
  async download(auth: AuthContext, ticketId: string) {
    const ticket = await this.organizations.withVerifiedActor(auth, (tx) =>
      tx.ticket.findFirst({
        where: { id: ticketId, registration: { userId: auth.user.id } },
        include: { registration: { include: { event: true } } },
      }),
    );
    if (!ticket) throw new NotFoundException('Ticket not found');
    return this.pdf(ticket);
  }
  private async pdf(ticket: {
    id: string;
    credential: string;
    revokedAt: Date | null;
    registration: {
      attendeeName: string;
      locale: string;
      event: {
        title: string;
        startsAt: Date | null;
        timezone: string;
        venue: string;
        onlineUrl: string;
        locationType: 'VENUE' | 'ONLINE';
      };
    };
  }) {
    const qr = await toBuffer('ventro:ticket:' + ticket.credential, {
      width: 320,
      margin: 1,
      errorCorrectionLevel: 'M',
    });
    const logo = await sharp(await readFile(join(__dirname, '../assets/ventro-logo.svg')))
      .resize({ width: 465 })
      .flatten({ background: '#101B35' })
      .jpeg({ quality: 90 })
      .toBuffer();
    return new Promise<Buffer>((resolve, reject) => {
      const doc = new PDFDocument({ size: 'A4', margin: 54 });
      const chunks: Buffer[] = [];
      doc.on('data', (chunk: Buffer) => chunks.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);
      const locale = ticket.registration.locale === 'ar' ? 'ar' : 'en';
      doc.registerFont(
        'VentroArabic',
        join(__dirname, '../assets/fonts/IBMPlexSansArabic-Regular.ttf'),
      );
      const text = (value: string, size: number, technicalValue?: string) =>
        pdfParagraph(doc, value, size, '#252B42', locale, technicalValue, 'left');
      doc.rect(54, 54, 487, 100).fill('#101B35');
      doc.image(logo, 72, 68, { width: 190 });
      doc.fillColor('#9B8CFF').fontSize(10).text('Every Event. Beyond the Moment.', 72, 122);
      doc.y = 184;
      pdfParagraph(doc, ticket.registration.event.title, 24, '#101B35', locale, undefined, 'left');
      doc.moveDown();
      text((locale === 'ar' ? 'المشارك: ' : 'Attendee: ') + ticket.registration.attendeeName, 14);
      text((locale === 'ar' ? 'رقم التذكرة: ' : 'Ticket ID: ') + ticket.id, 14, ticket.id);
      text(
        (locale === 'ar' ? 'الحالة: ' : 'Status: ') +
          (locale === 'ar'
            ? ticket.revokedAt
              ? 'ملغاة'
              : 'مؤكدة'
            : ticket.revokedAt
              ? 'REVOKED'
              : 'CONFIRMED'),
        14,
      );
      if (!ticket.revokedAt) doc.moveDown().image(qr, { fit: [180, 180], align: 'center' });
      doc.moveDown();
      text(
        locale === 'ar'
          ? 'أبرز رمز QR من صفحة تذكرتك أو رسالة التأكيد عند الدخول إلى الفعالية.'
          : 'Present the QR code from your ticket page or confirmation email at check-in.',
        11,
      );
      doc.end();
    });
  }

  async mine(auth: AuthContext) {
    return this.organizations.withVerifiedActor(auth, async (tx) => {
      const tickets = await tx.ticket.findMany({
        where: { registration: { userId: auth.user.id } },
        include: {
          registration: {
            include: {
              event: { select: { title: true, slug: true, startsAt: true, timezone: true } },
            },
          },
        },
        orderBy: { createdAt: 'desc' },
      });
      return {
        items: tickets.map((ticket) => ({
          id: ticket.id,
          credential: ticket.credential,
          revokedAt: ticket.revokedAt?.toISOString() ?? null,
          event: {
            ...ticket.registration.event,
            startsAt: ticket.registration.event.startsAt?.toISOString() ?? null,
          },
        })),
      };
    });
  }

  async revoke(auth: AuthContext, organizationId: string, ticketId: string, context: AuditContext) {
    return this.organizations.withTenant(auth, organizationId, 'events:state', async (tx) => {
      const ticket = await tx.ticket.findFirst({
        where: { id: ticketId, registration: { event: { organizationId } } },
      });
      if (!ticket) throw new NotFoundException('Ticket not found');
      if (ticket.revokedAt) throw new ConflictException('Ticket is already revoked');
      const updated = await tx.ticket.update({
        where: { id: ticketId },
        data: {
          revokedAt: new Date(),
          guestAccessHash: null,
          guestAccessExpiresAt: null,
          guestAccessEncrypted: null,
        },
      });
      await this.audit.write(
        'TICKET_REVOKED',
        auth.user.id,
        context,
        { ticketId },
        tx,
        organizationId,
      );
      return { id: updated.id, revokedAt: updated.revokedAt!.toISOString() };
    });
  }

  async scan(
    auth: AuthContext,
    organizationId: string,
    eventId: string,
    input: ScanTicketDto,
    context: AuditContext,
  ) {
    return this.organizations.withTenant(auth, organizationId, 'checkin:write', async (tx) => {
      const ticket = await tx.ticket.findUnique({
        where: { credential: input.credential },
        include: { registration: { include: { event: true } } },
      });
      if (
        !ticket ||
        ticket.registration.eventId !== eventId ||
        ticket.registration.event.organizationId !== organizationId
      )
        throw new NotFoundException('Ticket is not valid for this event');
      if (
        !(await tx.event.count({
          where: { id: eventId, organizationId, ...approvedPublicationWhere },
        }))
      )
        throw new ConflictException('Event is not open for check-in');
      if (ticket.revokedAt || ticket.registration.status !== 'CONFIRMED')
        throw new ConflictException('Ticket is revoked or inactive');
      if (input.sessionId) {
        const session = await tx.eventSession.findFirst({
          where: { id: input.sessionId, eventId },
          select: { id: true, title: true },
        });
        if (!session) throw new NotFoundException('Session is not part of this event');
        try {
          const attendance = await tx.sessionAttendance.create({
            data: { ticketId: ticket.id, sessionId: session.id, checkedInById: auth.user.id },
          });
          await this.audit.write(
            'SESSION_ATTENDANCE_RECORDED',
            auth.user.id,
            context,
            { eventId, ticketId: ticket.id, sessionId: session.id },
            tx,
            organizationId,
          );
          return {
            status: 'CONFIRMED',
            scope: 'SESSION',
            attendee: ticket.registration.attendeeName,
            session: session.title,
            checkedInAt: attendance.createdAt.toISOString(),
          };
        } catch (error) {
          if ((error as { code?: string }).code === 'P2002')
            throw new ConflictException('This ticket was already scanned for this session');
          throw error;
        }
      }
      try {
        const checkIn = await tx.checkIn.create({
          data: { ticketId: ticket.id, eventId, checkedInById: auth.user.id },
        });
        await this.audit.write(
          'EVENT_CHECKED_IN',
          auth.user.id,
          context,
          { eventId, ticketId: ticket.id },
          tx,
          organizationId,
        );
        return {
          status: 'CONFIRMED',
          scope: 'EVENT',
          attendee: ticket.registration.attendeeName,
          checkedInAt: checkIn.createdAt.toISOString(),
        };
      } catch (error) {
        if ((error as { code?: string }).code === 'P2002')
          throw new ConflictException('This ticket was already checked in');
        throw error;
      }
    });
  }

  async dashboard(auth: AuthContext, organizationId: string, eventId: string) {
    return this.organizations.withTenant(auth, organizationId, 'checkin:read', async (tx) => {
      const event = await tx.event.findFirst({
        where: { id: eventId, organizationId },
        select: { id: true },
      });
      if (!event) throw new NotFoundException('Event not found');
      const registered = await tx.registration.count({ where: { eventId, status: 'CONFIRMED' } });
      const checkedIn = await tx.checkIn.count({ where: { eventId } });
      const recent = await tx.checkIn.findMany({
        where: { eventId },
        include: { ticket: { include: { registration: true } } },
        orderBy: { createdAt: 'desc' },
        take: 20,
      });
      return {
        registered,
        checkedIn,
        attendancePercent: registered ? Math.round((checkedIn / registered) * 10000) / 100 : 0,
        recent: recent.map((item) => ({
          id: item.id,
          attendee: item.ticket.registration.attendeeName,
          createdAt: item.createdAt.toISOString(),
        })),
      };
    });
  }
}
