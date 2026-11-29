'use client';
import { useCallback, useRef, useState } from 'react';
import { Button } from '@ventro/ui';
import {
  engagementPollSchema,
  engagementQuestionListSchema,
  engagementQuestionSchema,
  type EngagementPoll,
  type Locale,
} from '@ventro/types';
import { text } from '../../lib/marketing/site';
import { useEngagementRoom } from '../../lib/engagement/use-room';
import { engagementRequest } from '../../lib/engagement/client';

export function LiveRoom({
  locale,
  eventId,
  title,
}: {
  locale: Locale;
  eventId: string;
  title: string;
}) {
  const t = useCallback((en: string, ar: string) => text(locale, en, ar), [locale]);
  const live = useEngagementRoom(eventId, 'participant', locale);
  const { polls, questions } = live;
  const [selected, setSelected] = useState<Record<string, string[]>>({});
  const [question, setQuestion] = useState('');
  const [actionMessage, setMessage] = useState('');
  const message = live.message || actionMessage;
  const [pending, setPending] = useState('');
  const busy = useRef(false);
  async function action(
    key: string,
    operation: () => Promise<void>,
    success: string,
    failure: string,
  ) {
    if (busy.current || !live.available) return;
    busy.current = true;
    setPending(key);
    setMessage('');
    try {
      await operation();
      setMessage(success);
    } catch {
      setMessage(failure);
    } finally {
      busy.current = false;
      setPending('');
    }
  }
  async function vote(poll: EngagementPoll) {
    await action(
      'vote:' + poll.id,
      async () => {
        const result = await engagementRequest('polls/' + poll.id + '/vote', engagementPollSchema, {
          optionIds: selected[poll.id] ?? [],
        });
        live.update([result]);
      },
      t('Vote recorded.', 'تم تسجيل التصويت.'),
      t('Vote was not accepted.', 'لم يُقبل التصويت.'),
    );
  }
  async function submit() {
    await action(
      'question',
      async () => {
        const result = await engagementRequest(
          'events/' + eventId + '/questions',
          engagementQuestionSchema,
          { content: question },
        );
        live.update([], [result]);
        setQuestion('');
      },
      t('Question submitted.', 'تم إرسال السؤال.'),
      t('Question could not be submitted.', 'تعذر إرسال السؤال.'),
    );
  }
  async function upvote(id: string) {
    await action(
      'upvote:' + id,
      async () => {
        const result = await engagementRequest(
          'questions/' + id + '/upvote',
          engagementQuestionListSchema,
          {},
        );
        live.update([], result);
      },
      t('Vote recorded.', 'تم تسجيل التصويت.'),
      t('Vote was not accepted.', 'لم يُقبل التصويت.'),
    );
  }
  return (
    <main className="container py-12">
      <p className="dash-eyebrow">VENTRO / LIVE</p>
      <h1>{title}</h1>
      <p>{t('Live polls and audience questions', 'استطلاعات مباشرة وأسئلة الجمهور')}</p>
      {message && <p role="status">{message}</p>}
      <section className="grid gap-5 mt-8">
        {polls.map((poll) => (
          <article className="m-feature-card" key={poll.id}>
            <h2>{poll.question}</h2>
            {poll.options.map((option) => {
              const picks = poll.votedOptionIds.length
                ? poll.votedOptionIds
                : (selected[poll.id] ?? []);
              const active = picks.includes(option.id);
              return (
                <label className="block my-2" key={option.id}>
                  <input
                    type={poll.multiple ? 'checkbox' : 'radio'}
                    name={poll.id}
                    checked={active}
                    disabled={Boolean(pending) || poll.votedOptionIds.length > 0}
                    onChange={(e) =>
                      setSelected((value) => ({
                        ...value,
                        [poll.id]: poll.multiple
                          ? e.target.checked
                            ? [...picks, option.id]
                            : picks.filter((x) => x !== option.id)
                          : e.target.checked
                            ? [option.id]
                            : [],
                      }))
                    }
                  />{' '}
                  {option.label} <small>({option.votes})</small>
                </label>
              );
            })}
            <Button
              disabled={
                Boolean(pending) ||
                !live.available ||
                poll.votedOptionIds.length > 0 ||
                !selected[poll.id]?.length
              }
              onClick={() => void vote(poll)}
            >
              {t('Vote', 'تصويت')}
            </Button>
          </article>
        ))}
      </section>
      <section className="m-feature-card mt-8">
        <h2>{t('Ask a question', 'اطرح سؤالًا')}</h2>
        <textarea
          className="ui-textarea"
          aria-label={t('Your question', 'سؤالك')}
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          maxLength={1000}
        />
        <Button
          className="mt-3"
          disabled={Boolean(pending) || !live.available || !question.trim()}
          onClick={() => void submit()}
        >
          {t('Submit question', 'إرسال السؤال')}
        </Button>
        <ul className="mt-5">
          {questions.map((item) => (
            <li key={item.id}>
              <strong>{item.content}</strong> · {item.votes} {t('votes', 'أصوات')}{' '}
              {item.answeredAt && ' ✓'}{' '}
              <Button
                variant="ghost"
                disabled={Boolean(pending) || item.hasVoted}
                aria-label={t('Upvote question: ', 'التصويت للسؤال: ') + item.content}
                onClick={() => void upvote(item.id)}
              >
                {t('Upvote', 'تصويت للسؤال')}
              </Button>
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}
