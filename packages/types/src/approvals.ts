import { z } from 'zod';

export const approvalStatusSchema = z.enum([
  'NOT_SUBMITTED',
  'PENDING',
  'APPROVED',
  'REJECTED',
  'LEGACY',
  'INFORMATION_REQUIRED',
  'SUSPENDED',
]);
export type ApprovalStatus = z.infer<typeof approvalStatusSchema>;
export const approvalReviewSchema = z.object({
  version: z.number().int().nonnegative(),
  requestedAt: z.iso.datetime().nullable(),
  reviewedAt: z.iso.datetime().nullable(),
  reason: z.string(),
});
