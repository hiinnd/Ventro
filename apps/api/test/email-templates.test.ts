import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import type { EmailKind } from '../src/generated/prisma/client';
const compiled = createRequire(import.meta.url);
const { renderTransactionalEmail, emailPayloadSchema } = compiled(
  '../dist/auth/email.templates.js',
) as typeof import('../dist/auth/email.templates.js');
const { smtpAcceptance, emailFailureCode } = compiled(
  '../dist/auth/email.service.js',
) as typeof import('../dist/auth/email.service.js');

describe('transactional email content and acceptance contracts', () => {
  it.each(['en', 'ar'] as const)('renders organization verification statuses and escaped decision reasons: %s', locale => {
    for (const status of ['NOT_SUBMITTED', 'PENDING', 'APPROVED', 'REJECTED', 'INFORMATION_REQUIRED', 'SUSPENDED'] as const) {
      const mail = renderTransactionalEmail('APPROVAL_DECIDED', {
        to: 'owner@example.test', locale, link: 'https://ventro.example/' + locale + '/organizations/62558231-0b7b-4074-b22a-29308af7e707/settings',
        approval: { target: 'ORGANIZATION', targetId: '62558231-0b7b-4074-b22a-29308af7e707', organizationId: '62558231-0b7b-4074-b22a-29308af7e707', version: 1, status, recipientRole: 'ORGANIZER', title: 'Institutional fixture', reason: 'Institution <script>unsafe()</script> needs review' },
      }, 'support@example.test', { qr: false, cover: false });
      expect(mail.html).toContain('cid:ventro-logo');
      expect(mail.html).toContain('dir="' + (locale === 'ar' ? 'rtl' : 'ltr') + '"');
      expect(mail.html).toContain('&lt;script&gt;');
      expect(mail.html).not.toContain('<script>');
      expect(mail.text).toContain('Institutional fixture');
      expect(mail.text).toContain('needs review');
      if (status === 'SUSPENDED') expect(mail.text).toContain(locale === 'ar' ? 'تم تعليق المؤسسة' : 'Organization suspended');
      if (status === 'INFORMATION_REQUIRED') expect(mail.text).toContain(locale === 'ar' ? 'مطلوب معلومات إضافية' : 'Additional information required');
    }
  });
  it.each(['en', 'ar'] as const)(
    'renders every email kind with safe HTML, plain text, branding and direction: %s',
    (locale) => {
      const kinds: EmailKind[] = [
        'VERIFY_EMAIL',
        'PASSWORD_RESET',
        'PASSWORD_CHANGED',
        'ORGANIZATION_INVITE',
        'EVENT_NOTIFICATION',
        'EVENT_REMINDER',
        'EVENT_UPDATED',
        'EVENT_CANCELLED',
        'CERTIFICATE_NOTIFICATION',
      ];
      for (const kind of kinds) {
        const result = renderTransactionalEmail(
          kind,
          {
            to: 'fixture@example.test',
            locale,
            participantName: '<img src=x onerror=alert(1)>',
            link: 'https://ventro.example/' + locale + '/tickets?token=private&x=1',
            organizationName: 'Organizer & Co',
            event: {
              title: 'Event <script>alert(1)</script>',
              organizerName: 'Organizer & Co',
              startsAt: '2026-12-01T12:00:00.000Z',
              timezone: 'Asia/Amman',
              locationType: 'ONLINE',
              onlineUrl: 'https://meeting.example/join',
              venue: '',
              ticketId: 'c560fadb-0076-40be-bb47-38f799cb012c',
            },
          },
          'support@example.test',
          { qr: kind === 'EVENT_NOTIFICATION', cover: true },
        );
        expect(result.html).toContain('dir="' + (locale === 'ar' ? 'rtl' : 'ltr') + '"');
        expect(result.html).toContain('cid:ventro-logo');
        expect(result.html).toContain('cid:ventro-event-cover');
        expect(result.html).not.toContain('<script>');
        expect(result.html).not.toContain('<img src=x');
        expect(result.html).toContain('&lt;script&gt;');
        for (const value of [
          'Organizer & Co',
          'Asia/Amman',
          'https://meeting.example/join',
          'c560fadb-0076-40be-bb47-38f799cb012c',
          'support@example.test',
        ])
          expect(result.text).toContain(value);
        if (kind === 'PASSWORD_CHANGED') expect(result.html).not.toContain('token=private');
        else expect(result.html).toContain('token=private&amp;x=1');
      }
    },
  );
  it.each(['javascript:alert(1)', 'data:text/html,x', 'https://user:password@example.test'])(
    'rejects unsafe outbound action links: %s',
    (link) => {
      expect(
        emailPayloadSchema.safeParse({ to: 'fixture@example.test', locale: 'en', link }).success,
      ).toBe(false);
    },
  );
  it('requires a successful SMTP response and the intended recipient in accepted, not rejected', () => {
    const accepted = {
      accepted: ['fixture@example.test'],
      rejected: [],
      messageId: '<id@ventro.test>',
      response: '250 2.0.0 accepted',
    };
    expect(smtpAcceptance(accepted as never, 'fixture@example.test')).toEqual({
      providerMessageId: '<id@ventro.test>',
      providerResponseCode: '250',
    });
    for (const info of [
      { ...accepted, accepted: [] },
      { ...accepted, rejected: ['fixture@example.test'] },
      { ...accepted, response: '451 temporary failure' },
      { ...accepted, accepted: ['other@example.test'] },
    ])
      expect(() => smtpAcceptance(info as never, 'fixture@example.test')).toThrow('acceptance');
  });
  it('keeps SMTP diagnostics useful without retaining recipient or message content', () => {
    expect(emailFailureCode({ code: 'ECONNREFUSED', message: 'fixture@example.test secret' })).toBe(
      'ECONNREFUSED',
    );
    expect(emailFailureCode({ responseCode: 451, response: 'private recipient' })).toBe('SMTP_451');
    expect(emailFailureCode({ code: 'fixture@example.test private' })).toBe('DELIVERY_ERROR');
  });
});
