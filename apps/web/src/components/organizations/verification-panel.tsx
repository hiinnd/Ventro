'use client';
import { useRef, useState } from 'react';
import Link from 'next/link';
import { z } from 'zod';
import {
  approvalStatusSchema,
  evidenceKindSchema,
  organizationTypeSchema,
  requiredEvidence,
  verificationSchema,
  type Locale,
  type OrganizationVerification,
  type VerificationDetails,
} from '@ventro/types';
import { Badge, Button, Card, FormField, Input, Textarea } from '@ventro/ui';
import { approvalLabel } from '../../lib/organizations/approval-label';
import {
  copy,
  FoundationSelect,
  foundationRequest,
  useFoundation,
  useFoundationAction,
} from '../platform/foundation-client';

const typeNames: Record<string, [string, string]> = {
  COMPANY: ['Company', 'شركة'],
  EDUCATIONAL_INSTITUTION: ['Educational institution', 'مؤسسة تعليمية'],
  TRAINING_PROVIDER: ['Training provider', 'مركز تدريب'],
  NONPROFIT: ['Nonprofit organization', 'جهة غير ربحية'],
  COMMUNITY: ['Community', 'مجتمع'],
  OTHER: ['Other organization', 'جهة أخرى'],
  REGISTRATION: ['Organization registration certificate', 'شهادة تسجيل المؤسسة'],
  AUTHORIZATION: ['Institutional organizer authorization letter', 'كتاب تفويض مؤسسي للمنظّم'],
  AFFILIATION: [
    'Institutional affiliation / authorization letter',
    'كتاب انتساب أو تفويض من المؤسسة التعليمية',
  ],
};
export function VerificationPanel({
  locale,
  organizationId,
  slug,
  admin = false,
  onChange,
}: {
  locale: Locale;
  organizationId: string;
  slug?: string;
  admin?: boolean;
  onChange?: () => void | Promise<void>;
}) {
  const t = copy(locale);
  const data = useFoundation(
    'organizations/' + organizationId + '/verification',
    verificationSchema,
    locale,
  );
  return (
    <Card className="workspace-panel">
      <div className="workspace-panel-heading">
        <h2>{t('Organization verification', 'توثيق المؤسسة')}</h2>
        <p>
          {t(
            'Organizer operations require platform administrator approval. Attendee accounts do not require this approval.',
            'العمليات التنظيمية تتطلب موافقة أدمن المنصة. حسابات المشاركين لا تحتاج هذه الموافقة.',
          )}
        </p>
      </div>
      {data.state}
      <Button variant="outline" onClick={data.refresh}>
        {t('Reload verification', 'تحديث بيانات التوثيق')}
      </Button>
      {data.data && (
        <VerificationForm
          key={data.data.approvalReview.version}
          locale={locale}
          value={data.data}
          admin={admin}
          slug={slug}
          onChange={async () => {
            data.refresh();
            await onChange?.();
          }}
        />
      )}
    </Card>
  );
}
function VerificationForm({
  locale,
  value,
  admin,
  slug,
  onChange,
}: {
  locale: Locale;
  value: OrganizationVerification;
  admin: boolean;
  slug?: string;
  onChange: () => Promise<void>;
}) {
  const t = copy(locale),
    action = useFoundationAction(locale);
  const label = (key: string) => typeNames[key]?.[locale === 'ar' ? 1 : 0] ?? key;
  const [details, setDetails] = useState<VerificationDetails>({
    ...value.details,
    organizationType: value.details.organizationType ?? 'COMPANY',
  });
  const [kind, setKind] = useState(requiredEvidence(details.organizationType));
  const [file, setFile] = useState<File>();
  const fileInput = useRef<HTMLInputElement>(null);
  const [decision, setDecision] = useState(
    value.approvalStatus === 'APPROVED' ? 'SUSPEND' : 'REQUEST_INFORMATION',
  );
  const [reason, setReason] = useState(''),
    [confirmed, setConfirmed] = useState(false);
  const path = 'organizations/' + value.organizationId;
  const decisions =
    value.approvalStatus === 'PENDING'
      ? ['REQUEST_INFORMATION', 'APPROVE', 'REJECT', 'SUSPEND']
      : value.approvalStatus === 'SUSPENDED'
        ? ['REQUEST_INFORMATION', 'APPROVE']
        : value.approvalStatus === 'INFORMATION_REQUIRED'
          ? ['REJECT', 'SUSPEND']
          : ['REQUEST_INFORMATION', 'SUSPEND'];
  const decisionLabel = (key: string) =>
    ({
      APPROVE: t('Approve / reinstate organization', 'الموافقة على المؤسسة / إعادة تفعيلها'),
      REJECT: t('Reject verification', 'رفض التوثيق'),
      REQUEST_INFORMATION: t('Request additional information', 'طلب معلومات إضافية'),
      SUSPEND: t('Suspend organization', 'تعليق المؤسسة'),
    })[key] ?? key;
  return (
    <div className="workspace-stack">
      {action.notice}
      <Badge>{approvalLabel(locale, value.approvalStatus)}</Badge>
      {value.approvalReview.reason && (
        <p className="whitespace-pre-wrap break-words">{value.approvalReview.reason}</p>
      )}
      {slug && value.approvalStatus === 'APPROVED' && (
        <Link className="ui-focus" href={'/' + locale + '/organizers/' + slug}>
          {t('View verified public profile', 'عرض الملف العام الموثّق')}
        </Link>
      )}
      {!admin && (
        <p className="workspace-muted">
          {t(
            'Changing identity details or removing/replacing evidence requires a new review. Suspension can only be lifted by an administrator.',
            'تغيير بيانات الهوية أو حذف الإثبات أو استبداله يتطلب مراجعة جديدة. رفع التعليق يتم بواسطة الأدمن فقط.',
          )}
        </p>
      )}
      <form
        className="workspace-form"
        onSubmit={(event) => {
          event.preventDefault();
          void action.run(async () => {
            await foundationRequest(path + '/verification', verificationSchema, 'PATCH', details);
            await onChange();
          });
        }}
      >
        <fieldset className="workspace-form-grid" disabled={admin || action.pending}>
          {admin && !value.details.organizationType ? (
            <p>{t('Organization type has not been provided.', 'لم يتم تقديم نوع المؤسسة بعد.')}</p>
          ) : (
            <FoundationSelect
              label={t('Organization type', 'نوع المؤسسة')}
              locale={locale}
              value={details.organizationType}
              options={[...organizationTypeSchema.options]}
              optionLabel={label}
              onChange={(value) => {
                const type = organizationTypeSchema.parse(value);
                setDetails({ ...details, organizationType: type });
                setKind(requiredEvidence(type));
              }}
              disabled={admin || action.pending}
            />
          )}
          <FormField label={t('Legal / institutional name', 'الاسم القانوني / المؤسسي')} required>
            <Input
              required
              minLength={2}
              maxLength={180}
              value={details.legalName}
              onChange={(event) => setDetails({ ...details, legalName: event.target.value })}
            />
          </FormField>
          <FormField label={t('Country code (e.g. JO)', 'رمز البلد (مثل JO)')} required>
            <Input
              dir="ltr"
              required
              pattern="[A-Z]{2}"
              maxLength={2}
              value={details.countryCode}
              onChange={(event) =>
                setDetails({ ...details, countryCode: event.target.value.toUpperCase() })
              }
            />
          </FormField>
          <FormField
            label={t('Institution registration number', 'رقم تسجيل المؤسسة')}
            required={requiredEvidence(details.organizationType) === 'REGISTRATION'}
          >
            <Input
              dir="ltr"
              required={requiredEvidence(details.organizationType) === 'REGISTRATION'}
              maxLength={100}
              value={details.registrationNumber}
              onChange={(event) =>
                setDetails({ ...details, registrationNumber: event.target.value })
              }
            />
          </FormField>
          <FormField
            label={t('Affiliation / authorizing institution', 'الانتساب / المؤسسة المانحة للتفويض')}
            required={requiredEvidence(details.organizationType) !== 'REGISTRATION'}
          >
            <Input
              required={requiredEvidence(details.organizationType) !== 'REGISTRATION'}
              maxLength={300}
              value={details.affiliation}
              onChange={(event) => setDetails({ ...details, affiliation: event.target.value })}
            />
          </FormField>
        </fieldset>
        {!admin && (
          <Button disabled={action.pending}>
            {t('Save verification details', 'حفظ بيانات التوثيق')}
          </Button>
        )}
      </form>
      {(!admin || value.details.organizationType) && (
        <p>
          {t('Required evidence: ', 'الإثبات المطلوب: ')}
          {label(requiredEvidence(details.organizationType))}
        </p>
      )}
      <p className="workspace-muted">
        {t(
          'Private institutional documents only. Do not upload personal identity cards, passwords, financial details or unrelated personal data. Static PNG/JPEG/WebP images, up to 2 MiB; PDF is not supported.',
          'مستندات مؤسسية خاصة فقط. لا ترفع هويات شخصية أو كلمات مرور أو بيانات مالية أو بيانات شخصية غير ضرورية. صور PNG/JPEG/WebP ثابتة حتى 2 MiB؛ ملفات PDF غير مدعومة.',
        )}
      </p>
      <p className="workspace-muted">
        {t(
          `Evidence expires after at most ${value.retention.pendingDays} days while pending, shortened to ${value.retention.decisionDays} days after a decision. Expired files are deleted; the decision record remains.`,
          `تنتهي صلاحية الإثبات خلال ${value.retention.pendingDays} يومًا كحد أقصى أثناء الانتظار، وتُقصّر إلى ${value.retention.decisionDays} يومًا بعد القرار. تُحذف الملفات المنتهية ويبقى سجل القرار.`,
        )}
      </p>
      {value.documents.map((doc) => (
        <div className="flex flex-wrap items-center gap-3" key={doc.id}>
          <span>
            {label(doc.kind)} · {new Date(doc.expiresAt).toLocaleDateString(locale)}
          </span>
          {doc.available ? (
            <a
              className="ui-focus"
              href={'/api/' + path + '/verification/documents/' + doc.id}
              download
            >
              {t('Download private evidence', 'تنزيل الإثبات الخاص')}
            </a>
          ) : (
            <span>{t('Expired — upload again', 'منتهي الصلاحية — ارفع الإثبات مجددًا')}</span>
          )}
          {!admin && (
            <Button
              variant="outline"
              disabled={action.pending}
              onClick={() =>
                void action.run(async () => {
                  await foundationRequest(
                    path + '/verification/documents/' + doc.id,
                    verificationSchema,
                    'DELETE',
                  );
                  await onChange();
                })
              }
            >
              {t('Remove evidence', 'حذف الإثبات')}
            </Button>
          )}
        </div>
      ))}
      {!admin && (
        <form
          className="workspace-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (!file) return;
            void action.run(async () => {
              const body = new FormData();
              body.set('file', file);
              const response = await fetch(
                '/api/' + path + '/verification/documents/' + kind.toLowerCase(),
                {
                  method: 'POST',
                  credentials: 'same-origin',
                  headers: { 'X-Ventro-CSRF': '1' },
                  body,
                },
              );
              if (!response.ok) throw new Error('Evidence upload failed');
              verificationSchema.parse(await response.json());
              setFile(undefined);
              if (fileInput.current) fileInput.current.value = '';
              await onChange();
            });
          }}
        >
          <FoundationSelect
            label={t('Evidence type', 'نوع الإثبات')}
            value={kind}
            options={[...evidenceKindSchema.options]}
            optionLabel={label}
            locale={locale}
            disabled={action.pending}
            onChange={(value) => setKind(evidenceKindSchema.parse(value))}
          />
          <FormField label={t('Choose verification evidence', 'اختر إثبات المؤسسة')} required>
            <Input
              ref={fileInput}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              required
              disabled={action.pending}
              onChange={(event) => setFile(event.target.files?.[0])}
            />
          </FormField>
          <Button disabled={action.pending || !file || file.size > 2097152}>
            {t('Upload private evidence', 'رفع الإثبات الخاص')}
          </Button>
        </form>
      )}
      {admin && (
        <form
          className="workspace-form"
          onSubmit={(event) => {
            event.preventDefault();
            void action.run(async () => {
              await foundationRequest(
                'platform/organizations/' + value.organizationId + '/approval',
                z.object({ approvalStatus: approvalStatusSchema }),
                'PATCH',
                {
                  decision: decisions.includes(decision) ? decision : decisions[0]!,
                  reason,
                  confirmed,
                  version: value.approvalReview.version,
                },
              );
              await onChange();
            });
          }}
        >
          <FoundationSelect
            label={t('Review decision', 'قرار المراجعة')}
            value={decisions.includes(decision) ? decision : decisions[0]!}
            onChange={setDecision}
            options={decisions}
            optionLabel={decisionLabel}
            locale={locale}
            disabled={action.pending}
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
              'I reviewed the institutional details and evidence and documented this decision.',
              'راجعت البيانات والإثباتات المؤسسية ووثّقت سبب القرار.',
            )}
          </label>
          <Button disabled={action.pending || !confirmed}>
            {t('Confirm review decision', 'تأكيد قرار المراجعة')}
          </Button>
        </form>
      )}
    </div>
  );
}
