import { z } from 'zod';

export const engagementViewSchema = z.enum(['participant', 'organizer', 'presenter']);
export type EngagementView = z.infer<typeof engagementViewSchema>;
export const engagementPollSchema = z.object({
  id: z.uuid(),
  eventId: z.uuid(),
  question: z.string().max(500),
  multiple: z.boolean(),
  status: z.enum(['DRAFT', 'LIVE', 'CLOSED']),
  revision: z.number().int().nonnegative(),
  createdAt: z.iso.datetime(),
  votedOptionIds: z.array(z.uuid()).max(20),
  options: z
    .array(
      z.object({ id: z.uuid(), label: z.string().max(200), votes: z.number().int().nonnegative() }),
    )
    .max(20),
});
export type EngagementPoll = z.infer<typeof engagementPollSchema>;
export const engagementQuestionSchema = z.object({
  id: z.uuid(),
  eventId: z.uuid(),
  content: z.string().max(1000),
  revision: z.number().int().nonnegative(),
  hidden: z.boolean(),
  createdAt: z.iso.datetime(),
  answeredAt: z.iso.datetime().nullable(),
  votes: z.number().int().nonnegative(),
  hasVoted: z.boolean(),
});
export type EngagementQuestion = z.infer<typeof engagementQuestionSchema>;
export const engagementTombstoneSchema = z.object({
  id: z.uuid(),
  revision: z.number().int().nonnegative(),
});
export const engagementStateSchema = z.object({
  eventId: z.uuid(),
  view: engagementViewSchema,
  complete: z.boolean(),
  polls: z.array(engagementPollSchema),
  closedPolls: z.array(engagementTombstoneSchema),
  questions: z.array(engagementQuestionSchema),
  hiddenQuestions: z.array(engagementTombstoneSchema),
});
export type EngagementState = z.infer<typeof engagementStateSchema>;
export const engagementRoomInfoSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  slug: z.string(),
});
export const engagementErrorSchema = z.object({
  code: z.string().max(40).optional(),
  retryable: z.boolean().optional(),
});
export const engagementPollListSchema = z.object({ items: z.array(engagementPollSchema) });
export const engagementQuestionListSchema = z.array(engagementQuestionSchema);
export const engagementEventOptionsSchema = z.object({
  items: z.array(
    z.object({
      id: z.uuid(),
      title: z.string(),
      status: z.enum(['DRAFT', 'PUBLISHED', 'UNPUBLISHED', 'CANCELLED']),
    }),
  ),
});
