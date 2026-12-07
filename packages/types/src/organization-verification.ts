import { z } from 'zod';
import { approvalStatusSchema, approvalReviewSchema } from './approvals';

export const organizationTypeSchema = z.enum([
  'COMPANY',
  'EDUCATIONAL_INSTITUTION',
  'TRAINING_PROVIDER',
  'NONPROFIT',
  'COMMUNITY',
  'OTHER',
]);
export const evidenceKindSchema = z.enum(['REGISTRATION', 'AUTHORIZATION', 'AFFILIATION']);
export const verificationDetailsSchema = z
  .object({
    organizationType: organizationTypeSchema,
    legalName: z.string().trim().min(2).max(180),
    countryCode: z.string().regex(/^[A-Z]{2}$/),
    registrationNumber: z.string().trim().max(100),
    affiliation: z.string().trim().max(300),
  })
  .strict();
export type VerificationDetails = z.infer<typeof verificationDetailsSchema>;
export function requiredEvidence(type: z.infer<typeof organizationTypeSchema>) {
  return ['COMPANY', 'TRAINING_PROVIDER', 'NONPROFIT'].includes(type)
    ? ('REGISTRATION' as const)
    : type === 'EDUCATIONAL_INSTITUTION'
      ? ('AFFILIATION' as const)
      : ('AUTHORIZATION' as const);
}
export const verificationSchema = z.object({
  organizationId: z.uuid(),
  approvalStatus: approvalStatusSchema,
  approvalReview: approvalReviewSchema,
  details: verificationDetailsSchema.extend({
    organizationType: organizationTypeSchema.nullable(),
    legalName: z.string(),
    countryCode: z.string(),
  }),
  documents: z.array(
    z.object({
      id: z.uuid(),
      kind: evidenceKindSchema,
      byteSize: z.number().int(),
      createdAt: z.iso.datetime(),
      expiresAt: z.iso.datetime(),
      available: z.boolean(),
    }),
  ),
  retention: z.object({ pendingDays: z.number().int(), decisionDays: z.number().int() }),
});
export type OrganizationVerification = z.infer<typeof verificationSchema>;
export const publicOrganizationSchema = z.object({
  id: z.uuid(),
  slug: z.string(),
  name: z.string(),
  description: z.string(),
  website: z.string(),
  verified: z.literal(true),
});
