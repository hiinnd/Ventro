import { z } from 'zod';
import type { EmailKind } from '../generated/prisma/client';

const webUrl = z.url().refine((value) => {
  const url = new URL(value);
  return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password;
});
export const emailPayloadSchema = z.object({
  to: z.email(),
  locale: z.enum(['en', 'ar']),
  participantName: z.string().max(100).optional(),
  link: webUrl.optional(),
  organizationName: z.string().max(120).optional(),
  approval: z
    .object({
      target: z.enum(['ORGANIZATION', 'EVENT']),
      targetId: z.uuid(),
      organizationId: z.uuid(),
      version: z.number().int().nonnegative(),
      status: z.enum([
        'NOT_SUBMITTED',
        'PENDING',
        'APPROVED',
        'REJECTED',
        'INFORMATION_REQUIRED',
        'SUSPENDED',
      ]),
      recipientRole: z.enum(['ADMIN', 'ORGANIZER']),
      title: z.string().max(180),
      reason: z.string().max(500).optional(),
    })
    .optional(),
  event: z
    .object({
      title: z.string().min(1).max(180),
      startsAt: z.string().datetime().nullable(),
      timezone: z.string().min(1).max(80),
      locationType: z.enum(['VENUE', 'ONLINE']),
      venue: z.string().max(300),
      onlineUrl: z.string().max(500),
      credential: z.uuid().optional(),
      ticketId: z.uuid().optional(),
      ticketUrl: webUrl.optional(),
      organizerName: z.string().max(120).optional(),
      supportEmail: z.email().optional(),
    })
    .optional(),
});
export type EmailPayload = z.infer<typeof emailPayloadSchema>;
export const escapeEmailHtml = (value: string) =>
  value.replace(
    /[&<>'"]/g,
    (character) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' })[character]!,
  );

const copy = {
  en: {
    APPROVAL_REQUESTED: [
      'A VENTRO approval request needs review',
      'A new review request is waiting in Platform Admin. Check the organization and event details before making a decision.',
      'Review request',
    ],
    APPROVAL_DECIDED: [
      'Your VENTRO review decision is available',
      'A platform administrator reviewed your request. Open your workspace to see the current decision and any requested corrections.',
      'View decision',
    ],
    VERIFY_EMAIL: [
      'Verify your VENTRO email',
      'Open the link and choose Verify email. This link expires within 24 hours.',
      'Verify email',
    ],
    PASSWORD_RESET: [
      'Reset your VENTRO password',
      'Choose a new password using this link. It expires within 30 minutes. Ignore this message if you did not request it.',
      'Reset password',
    ],
    PASSWORD_CHANGED: [
      'Your VENTRO password was changed',
      'Your account password was changed and previous sessions were revoked. If this was not you, request a password reset immediately.',
      '',
    ],
    ORGANIZATION_INVITE: [
      'Your VENTRO team invitation',
      'Sign in with the verified invited email, then accept or decline the team invitation within 7 days.',
      'View invitation',
    ],
    EVENT_NOTIFICATION: [
      'Your VENTRO registration is confirmed',
      'Your registration is confirmed and your ticket is ready. Keep this email and show your QR code at event check-in.',
      'View Ticket',
    ],
    EVENT_REMINDER: [
      'Your VENTRO event reminder',
      'Your event is coming up. Check the date, time zone and joining details below, and keep your ticket ready.',
      'View Ticket',
    ],
    EVENT_UPDATED: [
      'Your VENTRO event has been updated',
      'The organizer updated your event. Please review the current event details below.',
      'View Ticket',
    ],
    EVENT_CANCELLED: [
      'Your VENTRO event has been cancelled',
      'The organizer cancelled this event. Your registration and admission ticket are no longer valid. Contact the organizer if you need help.',
      'View registrations',
    ],
    CERTIFICATE_NOTIFICATION: [
      'Your VENTRO certificate is ready',
      'Your event certificate has been generated. Use the secure verification page below to view its current validity.',
      'View certificate',
    ],
  },
  ar: {
    APPROVAL_REQUESTED: [
      'طلب موافقة جديد بانتظار المراجعة في VENTRO',
      'يوجد طلب مراجعة جديد في إدارة المنصة. راجع بيانات الجهة ومحتوى الفعالية قبل اتخاذ القرار.',
      'مراجعة الطلب',
    ],
    APPROVAL_DECIDED: [
      'قرار مراجعة طلبك في VENTRO متاح',
      'راجع أدمن المنصة طلبك. افتح مساحة مؤسستك للاطلاع على القرار الحالي والتعديلات المطلوبة إن وُجدت.',
      'عرض القرار',
    ],
    VERIFY_EMAIL: [
      'تأكيد بريدك في VENTRO',
      'افتح الرابط ثم اختر تأكيد البريد. تنتهي صلاحيته خلال ٢٤ ساعة.',
      'تأكيد البريد',
    ],
    PASSWORD_RESET: [
      'إعادة تعيين كلمة مرور VENTRO',
      'اختر كلمة مرور جديدة عبر الرابط. تنتهي صلاحيته خلال ٣٠ دقيقة. تجاهل الرسالة إن لم تطلبها.',
      'إعادة تعيين كلمة المرور',
    ],
    PASSWORD_CHANGED: [
      'تم تغيير كلمة مرور VENTRO',
      'تم تغيير كلمة مرور حسابك وإلغاء جلساته السابقة. إن لم تطلب ذلك، استخدم استعادة كلمة المرور فورًا.',
      '',
    ],
    ORGANIZATION_INVITE: [
      'دعوة إلى فريق VENTRO',
      'سجّل الدخول بحساب بريد الدعوة المؤكّد، ثم اقبل أو ارفض دعوة الفريق خلال ٧ أيام.',
      'عرض الدعوة',
    ],
    EVENT_NOTIFICATION: [
      'تم تأكيد تسجيلك وتذكرتك جاهزة',
      'تم تأكيد تسجيلك وأصبحت تذكرتك جاهزة. احتفظ بهذه الرسالة وأبرز رمز QR عند الدخول إلى الفعالية.',
      'عرض التذكرة',
    ],
    EVENT_REMINDER: [
      'تذكير بفعاليتك من VENTRO',
      'اقترب موعد فعاليتك. راجع الموعد والمنطقة الزمنية وتعليمات الانضمام أدناه، واحتفظ بتذكرتك.',
      'عرض التذكرة',
    ],
    EVENT_UPDATED: [
      'تم تحديث فعاليتك في VENTRO',
      'حدّث المنظّم تفاصيل فعاليتك. يرجى مراجعة البيانات الحالية أدناه.',
      'عرض التذكرة',
    ],
    EVENT_CANCELLED: [
      'تم إلغاء فعاليتك في VENTRO',
      'ألغى المنظّم هذه الفعالية. لم يعد تسجيلك أو تذكرة الدخول صالحًا. تواصل مع المنظّم إذا احتجت للمساعدة.',
      'عرض التسجيلات',
    ],
    CERTIFICATE_NOTIFICATION: [
      'شهادتك من VENTRO جاهزة',
      'تم إنشاء شهادة مشاركتك. استخدم صفحة التحقق أدناه للاطلاع على صلاحيتها الحالية.',
      'عرض الشهادة',
    ],
  },
} as const;

export function renderTransactionalEmail(
  kind: EmailKind,
  payload: EmailPayload,
  supportEmail: string,
  options: { qr: boolean; cover: boolean },
) {
  const arabic = payload.locale === 'ar';
  const t = (en: string, ar: string) => (arabic ? ar : en);
  const [subject, instructions, cta] = copy[payload.locale][kind];
  const accountMessage = kind === 'VERIFY_EMAIL' || kind === 'PASSWORD_RESET';
  const accountLabel =
    kind === 'VERIFY_EMAIL'
      ? t('ACCOUNT VERIFICATION', 'تأكيد الحساب')
      : t('PASSWORD RECOVERY', 'استعادة كلمة المرور');
  const validity =
    kind === 'VERIFY_EMAIL'
      ? t(
          'Valid for 24 hours from your request · One use only',
          'صالح لمدة ٢٤ ساعة من وقت الطلب · يُستخدم مرة واحدة',
        )
      : t(
          'Valid for 30 minutes from your request · One use only',
          'صالح لمدة ٣٠ دقيقة من وقت الطلب · يُستخدم مرة واحدة',
        );
  const accountNotice =
    kind === 'VERIFY_EMAIL'
      ? t(
          'If you did not create a VENTRO account, you can ignore this message. Your email will not be verified without your confirmation.',
          'إذا لم تنشئ حسابًا في VENTRO، يمكنك تجاهل هذه الرسالة. لن يُؤكّد بريدك دون موافقتك.',
        )
      : t(
          'If you did not request a password reset, ignore this message. Your password will stay unchanged.',
          'إذا لم تطلب إعادة تعيين كلمة المرور، تجاهل هذه الرسالة. ستبقى كلمة مرورك دون تغيير.',
        );
  const e = escapeEmailHtml;
  const event = payload.event;
  const support = event?.supportEmail || supportEmail;
  const greeting = payload.participantName
    ? t('Hello ', 'مرحبًا ') + payload.participantName
    : t('Hello', 'مرحبًا');
  const details: Array<[string, string]> = [];
  if (payload.approval) {
    details.push([
      payload.approval.target === 'ORGANIZATION'
        ? t('Organization', 'المؤسسة')
        : t('Event', 'الفعالية'),
      payload.approval.title,
    ]);
    details.push([
      t('Review status', 'حالة المراجعة'),
      payload.approval.status === 'PENDING'
        ? t('Pending review', 'بانتظار المراجعة')
        : payload.approval.status === 'APPROVED'
          ? t('Approved', 'موافق عليه')
          : payload.approval.status === 'INFORMATION_REQUIRED'
            ? t('Additional information required', 'مطلوب معلومات إضافية')
            : payload.approval.status === 'SUSPENDED'
              ? t('Organization suspended', 'تم تعليق المؤسسة')
              : payload.approval.status === 'NOT_SUBMITTED'
                ? t('Submit for review again', 'أعد الإرسال للمراجعة')
                : t('Rejected', 'مرفوض'),
    ]);
    if (payload.approval.reason)
      details.push([t('Administrator note', 'ملاحظة الأدمن'), payload.approval.reason]);
  }
  if (payload.organizationName && !event)
    details.push([t('Organization', 'المؤسسة'), payload.organizationName]);
  if (event) {
    const date = event.startsAt
      ? new Intl.DateTimeFormat(arabic ? 'ar-JO' : 'en-JO', {
          dateStyle: 'full',
          timeStyle: 'short',
          timeZone: event.timezone,
        }).format(new Date(event.startsAt))
      : t('Date to be announced', 'سيُعلن الموعد لاحقًا');
    details.push([t('Event', 'الفعالية'), event.title]);
    if (event.organizerName) details.push([t('Organizer', 'المنظّم'), event.organizerName]);
    details.push([t('Date and time', 'التاريخ والوقت'), date]);
    details.push([t('Time zone', 'المنطقة الزمنية'), event.timezone]);
    details.push([
      t('Location / joining instructions', 'المكان / تعليمات الانضمام'),
      event.locationType === 'ONLINE'
        ? t('Online event', 'فعالية عبر الإنترنت') +
          (event.onlineUrl
            ? '\n' + event.onlineUrl
            : '\n' +
              t(
                'Contact the organizer for joining instructions.',
                'تواصل مع المنظّم للحصول على تعليمات الانضمام.',
              ))
        : event.venue ||
          t('Contact the organizer for the venue.', 'تواصل مع المنظّم لمعرفة المكان.'),
    ]);
    if (event.ticketId) details.push([t('Ticket identifier', 'معرّف التذكرة'), event.ticketId]);
  }
  const link = payload.link ?? event?.ticketUrl;
  const safety = options.qr
    ? t(
        'Your QR code is a private admission credential. Do not share this email or ticket link publicly.',
        'رمز QR هو معرّف دخول خاص بك. لا تشارك الرسالة أو رابط التذكرة علنًا.',
      )
    : t(
        'Keep private verification, reset and ticket links secure. Contact support if you did not expect this message.',
        'احتفظ بروابط التحقق والاستعادة والتذاكر بسرية. تواصل مع الدعم إن لم تكن تتوقع هذه الرسالة.',
      );
  const noTicketLink =
    event && !link && kind !== 'EVENT_CANCELLED'
      ? t(
          'For ticket access, use your original confirmation email. If that link expired, contact the organizer.',
          'للوصول إلى التذكرة، استخدم رسالة التأكيد الأصلية. إذا انتهت صلاحية الرابط فتواصل مع المنظّم.',
        )
      : '';
  const text = [
    'VENTRO — ' + t('Every Event. Beyond the Moment.', 'كل فعالية. أبعد من اللحظة.'),
    '',
    subject,
    greeting,
    instructions,
    ...(accountMessage ? [validity] : []),
    '',
    ...details.map(([label, value]) => label + ': ' + value),
    '',
    ...(link && cta ? [cta, link, ''] : []),
    noTicketLink,
    ...(accountMessage ? [accountNotice] : []),
    safety,
    '',
    t('Support: ', 'الدعم: ') + support,
    '',
    t(
      'This is a transactional message from VENTRO. Please keep it for your records.',
      'هذه رسالة معاملات من VENTRO. يرجى الاحتفاظ بها للرجوع إليها.',
    ),
  ]
    .filter((line) => line !== undefined)
    .join('\n');
  const html = `<!doctype html><html lang="${payload.locale}" dir="${arabic ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;background:#F6F7FB;color:#101B35;font-family:Arial,Tahoma,sans-serif;">
<div style="display:none;max-height:0;overflow:hidden;">${e(subject)}${accountMessage ? ' — ' + e(validity) : ''}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F6F7FB;"><tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-collapse:collapse;${accountMessage ? 'border:1px solid #E4E5EF;border-radius:16px;overflow:hidden;' : ''}direction:${arabic ? 'rtl' : 'ltr'};text-align:${arabic ? 'right' : 'left'};">
<tr><td bgcolor="#101B35"${accountMessage ? ' align="center"' : ''} style="padding:${accountMessage ? '32px 24px' : '24px'};background:#101B35;"><img src="cid:ventro-logo" width="210" height="43" alt="VENTRO" style="display:block;max-width:100%;height:auto;${accountMessage ? 'margin:0 auto;' : ''}"><p style="margin:12px 0 0;color:#9B8CFF;font-size:12px;">${e(t('Every Event. Beyond the Moment.', 'كل فعالية. أبعد من اللحظة.'))}</p></td></tr>
${options.cover ? `<tr><td><img src="cid:ventro-event-cover" width="600" alt="${e(event?.title ?? '')}" style="display:block;width:100%;height:auto;"></td></tr>` : ''}
<tr><td style="padding:28px 24px;">${accountMessage ? `<p style="margin:0 0 12px;color:#4D438F;font-size:11px;font-weight:bold;letter-spacing:${arabic ? '0' : '1.5px'};">${e(accountLabel)}</p>` : ''}<h1 style="margin:0 0 20px;font-size:26px;line-height:1.4;">${e(subject)}</h1><p style="line-height:1.8;">${e(greeting)}</p><p style="line-height:1.8;color:#252B42;">${e(instructions)}</p>
${accountMessage ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td style="padding:12px 16px;background:#F6F7FB;border:1px solid #E4E5EF;border-radius:8px;font-size:13px;line-height:1.8;color:#252B42;">${e(validity)}</td></tr></table>` : ''}
${details.length ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F6F7FB;">${details.map(([label, value]) => `<tr><td style="padding:12px 16px;word-break:break-word;"><strong style="font-size:12px;color:#52596D;">${e(label)}</strong><p style="margin:6px 0 0;line-height:1.7;white-space:pre-line;">${e(value)}</p></td></tr>`).join('')}</table>` : ''}
${options.qr ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 0;"><p style="font-weight:bold;">${e(t('Your check-in QR code', 'رمز QR الخاص بالدخول'))}</p><img src="cid:ventro-ticket-qr" width="220" height="220" alt="${e(t('Your check-in QR code', 'رمز QR الخاص بالدخول'))}" style="display:block;background:white;"></td></tr></table>` : ''}
${link && cta ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:24px auto;"><tr><td bgcolor="#5CE1C6" style="border-radius:8px;text-align:center;"><a href="${e(link)}" style="display:inline-block;padding:15px 24px;color:#101B35;font-weight:bold;text-decoration:none;line-height:1.5;">${e(cta)}</a></td></tr></table><p style="font-size:12px;line-height:1.7;word-break:break-all;">${e(t('If the button does not work, open this secure link:', 'إذا لم يعمل الزر، افتح هذا الرابط الآمن:'))}<br><a href="${e(link)}" style="color:#4D438F;">${e(link)}</a></p>` : ''}
${noTicketLink ? `<p style="line-height:1.7;">${e(noTicketLink)}</p>` : ''}
${accountMessage ? `<p style="margin:24px 0 12px;font-size:13px;line-height:1.8;color:#52596D;">${e(accountNotice)}</p>` : ''}
<p style="font-size:12px;line-height:1.8;color:#52596D;">${e(safety)}</p></td></tr>
<tr><td style="padding:24px;background:#F6F7FB;font-size:12px;line-height:1.8;color:#52596D;"><p style="margin:0 0 8px;">${e(t('Need help? Contact ', 'تحتاج للمساعدة؟ تواصل عبر '))}<a href="mailto:${e(support)}" style="color:#4D438F;">${e(support)}</a></p><p style="margin:0;">${e(t('This is a transactional message from VENTRO. Please keep it for your records.', 'هذه رسالة معاملات من VENTRO. يرجى الاحتفاظ بها للرجوع إليها.'))}</p><p style="margin:12px 0 0;font-weight:bold;">VENTRO</p></td></tr>
</table></td></tr></table></body></html>`;
  return { subject, text, html };
}
