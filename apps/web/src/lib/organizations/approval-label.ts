import type { ApprovalStatus, Locale } from '@ventro/types';
const labels: Record<ApprovalStatus, [string, string]> = {
  NOT_SUBMITTED: ['Not submitted for review', 'لم يُرسل للمراجعة'],
  PENDING: ['Awaiting administrator review', 'بانتظار مراجعة الإدارة'],
  APPROVED: ['Approved', 'تمت الموافقة'],
  REJECTED: ['Corrections requested', 'مطلوب تعديلات'],
  LEGACY: ['Historical record, not reviewed', 'سجل سابق لم تتم مراجعته'],
};
export const approvalLabel = (locale: Locale, status: ApprovalStatus) =>
  labels[status][locale === 'ar' ? 1 : 0];
