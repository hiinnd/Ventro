import type {
  EngagementPoll,
  EngagementQuestion,
  EngagementState,
  EngagementView,
} from '@ventro/types';

export type RoomState = {
  eventId: string;
  view: EngagementView;
  available: boolean;
  polls: Record<string, EngagementPoll>;
  closed: Record<string, number>;
  questions: Record<string, EngagementQuestion>;
  hidden: Record<string, number>;
};
export const emptyRoom = (eventId: string, view: EngagementView): RoomState => ({
  eventId,
  view,
  available: false,
  polls: {},
  closed: {},
  questions: {},
  hidden: {},
});
export function mergeRoom(current: RoomState, incoming: EngagementState): RoomState {
  if (current.eventId !== incoming.eventId || current.view !== incoming.view) return current;
  const next: RoomState = {
    ...current,
    available: current.available || incoming.complete,
    polls: { ...current.polls },
    closed: { ...current.closed },
    questions: { ...current.questions },
    hidden: { ...current.hidden },
  };
  for (const poll of incoming.polls) {
    const previous = next.polls[poll.id];
    if (poll.revision < Math.max(previous?.revision ?? -1, next.closed[poll.id] ?? -1)) continue;
    if (current.view === 'participant' && poll.status !== 'LIVE') {
      if (poll.status === 'CLOSED') next.closed[poll.id] = poll.revision;
      delete next.polls[poll.id];
      continue;
    }
    next.polls[poll.id] =
      previous?.revision === poll.revision
        ? {
            ...poll,
            votedOptionIds: [...new Set([...previous.votedOptionIds, ...poll.votedOptionIds])],
            options: poll.options.map((option) => ({
              ...option,
              votes: Math.max(
                option.votes,
                previous.options.find((row) => row.id === option.id)?.votes ?? 0,
              ),
            })),
          }
        : poll;
  }
  for (const row of incoming.closedPolls) {
    if (row.revision < Math.max(next.polls[row.id]?.revision ?? -1, next.closed[row.id] ?? -1))
      continue;
    next.closed[row.id] = row.revision;
    delete next.polls[row.id];
  }
  for (const question of incoming.questions) {
    const previous = next.questions[question.id];
    if (question.revision < Math.max(previous?.revision ?? -1, next.hidden[question.id] ?? -1))
      continue;
    if (current.view !== 'organizer' && question.hidden) {
      next.hidden[question.id] = question.revision;
      delete next.questions[question.id];
      continue;
    }
    next.questions[question.id] =
      previous?.revision === question.revision
        ? {
            ...question,
            votes: Math.max(previous.votes, question.votes),
            hasVoted: previous.hasVoted || question.hasVoted,
          }
        : question;
  }
  for (const row of incoming.hiddenQuestions) {
    if (row.revision < Math.max(next.questions[row.id]?.revision ?? -1, next.hidden[row.id] ?? -1))
      continue;
    next.hidden[row.id] = row.revision;
    delete next.questions[row.id];
  }
  return next;
}
