import type { ApprovalStatus, Locale } from '@ventro/types';
const labels: Record<ApprovalStatus, [string, string]> = {
  INFORMATION_REQUIRED: ['Additional information required', 'مطلوب معلومات إضافية'],
  SUSPENDED: ['Suspended', 'معلّقة'],
  NOT_SUBMITTED: ['Not submitted for review', 'لم يُرسل للمراجعة'],
  PENDING: ['Awaiting administrator review', 'بانتظار مراجعة الإدارة'],
  APPROVED: ['Approved', 'تمت الموافقة'],
  REJECTED: ['Rejected', 'مرفوضة'],
  LEGACY: ['Historical record, not reviewed', 'سجل سابق لم تتم مراجعته'],
};
export const approvalLabel = (locale: Locale, status: ApprovalStatus) =>
  labels[status][locale === 'ar' ? 1 : 0];
