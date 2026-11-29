import { describe, expect, it } from 'vitest';
import {
  engagementStateSchema,
  type EngagementPoll,
  type EngagementQuestion,
  type EngagementState,
} from '@ventro/types';
import { emptyRoom, mergeRoom } from '../src/lib/engagement/state';

const eventId = '11111111-1111-4111-8111-111111111111';
const poll: EngagementPoll = {
  id: '22222222-2222-4222-8222-222222222222',
  eventId,
  question: 'Question',
  multiple: false,
  status: 'LIVE',
  revision: 1,
  createdAt: '2026-11-29T10:00:00.000Z',
  votedOptionIds: [],
  options: [{ id: '44444444-4444-4444-8444-444444444444', label: 'Option', votes: 0 }],
};
const question: EngagementQuestion = {
  id: '33333333-3333-4333-8333-333333333333',
  eventId,
  content: 'Audience question',
  revision: 0,
  hidden: false,
  answeredAt: null,
  votes: 0,
  hasVoted: false,
  createdAt: '2026-11-29T10:00:00.000Z',
};
const packet = (change: Partial<EngagementState>): EngagementState => ({
  eventId,
  view: 'participant',
  complete: false,
  polls: [],
  closedPolls: [],
  questions: [],
  hiddenQuestions: [],
  ...change,
});

describe('realtime state ordering and privacy boundaries', () => {
  it('never rolls votes back or resurrects a closed poll after delayed packets', () => {
    let state = mergeRoom(
      emptyRoom(eventId, 'participant'),
      packet({ complete: true, polls: [poll] }),
    );
    state = mergeRoom(
      state,
      packet({ polls: [{ ...poll, revision: 3, options: [{ ...poll.options[0]!, votes: 2 }] }] }),
    );
    state = mergeRoom(
      state,
      packet({ polls: [{ ...poll, revision: 2, options: [{ ...poll.options[0]!, votes: 1 }] }] }),
    );
    expect(state.polls[poll.id]!.options[0]!.votes).toBe(2);
    state = mergeRoom(state, packet({ closedPolls: [{ id: poll.id, revision: 4 }] }));
    state = mergeRoom(state, packet({ polls: [{ ...poll, revision: 3 }] }));
    expect(state.polls[poll.id]).toBeUndefined();
  });
  it('keeps hidden questions removed and allows a newer explicit approval', () => {
    let state = mergeRoom(emptyRoom(eventId, 'participant'), packet({ questions: [question] }));
    state = mergeRoom(state, packet({ hiddenQuestions: [{ id: question.id, revision: 2 }] }));
    state = mergeRoom(state, packet({ questions: [{ ...question, revision: 1 }] }));
    expect(state.questions[question.id]).toBeUndefined();
    state = mergeRoom(
      state,
      packet({ questions: [{ ...question, revision: 3, votes: 1, hasVoted: true }] }),
    );
    state = mergeRoom(state, packet({ hiddenQuestions: [{ id: question.id, revision: 2 }] }));
    expect(state.questions[question.id]).toMatchObject({ revision: 3, votes: 1, hasVoted: true });
  });
  it('does not apply another event or a management projection to a participant room', () => {
    const state = emptyRoom(eventId, 'participant');
    expect(mergeRoom(state, packet({ eventId: poll.id, polls: [poll] }))).toBe(state);
    expect(
      mergeRoom(state, packet({ view: 'organizer', polls: [{ ...poll, status: 'DRAFT' }] })),
    ).toBe(state);
    expect(
      mergeRoom(
        state,
        packet({
          polls: [{ ...poll, status: 'DRAFT' }],
          questions: [{ ...question, hidden: true }],
        }),
      ).polls,
    ).toEqual({});
  });
  it('retains own vote feedback when equal-version responses arrive out of order', () => {
    let state = mergeRoom(
      emptyRoom(eventId, 'participant'),
      packet({
        polls: [
          {
            ...poll,
            votedOptionIds: [poll.options[0]!.id],
            options: [{ ...poll.options[0]!, votes: 1 }],
          },
        ],
        questions: [{ ...question, votes: 1, hasVoted: true }],
      }),
    );
    state = mergeRoom(state, packet({ polls: [poll], questions: [question] }));
    expect(state.polls[poll.id]!.votedOptionIds).toEqual([poll.options[0]!.id]);
    expect(state.polls[poll.id]!.options[0]!.votes).toBe(1);
    expect(state.questions[question.id]!.hasVoted).toBe(true);
    expect(engagementStateSchema.safeParse({ eventId, polls: 'broken' }).success).toBe(false);
  });
});
