'use client';
import { useRef, useState } from 'react';
import {
  engagementEventOptionsSchema,
  engagementPollSchema,
  engagementQuestionSchema,
  type EngagementPoll,
  type EngagementQuestion,
  type Locale,
  type Organization,
} from '@ventro/types';
import { Button, Input } from '@ventro/ui';
import { text } from '../../lib/marketing/site';
import { DashboardFailure, DashboardSkeleton, useDashboardData } from '../dashboard/data';
import { useEngagementRoom } from '../../lib/engagement/use-room';
import { engagementRequest } from '../../lib/engagement/client';

export function OrganizerEngagement({
  locale,
  organization,
}: {
  locale: Locale;
  organization: Organization;
}) {
  const t = (en: string, ar: string) => text(locale, en, ar);
  const [eventId, setEventId] = useState('');
  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState('');
  const [multiple, setMultiple] = useState(false);
  const [actionMessage, setMessage] = useState('');
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const live = useEngagementRoom(eventId, 'organizer', locale);
  const { polls, questions } = live;
  const message = live.message || actionMessage;
  const events = useDashboardData(
    'engagement/organizations/' + organization.id + '/events',
    engagementEventOptionsSchema,
    undefined,
    true,
  );
  async function action(operation: () => Promise<void>, success: string, failure: string) {
    if (busy.current || !live.available) return;
    busy.current = true;
    setPending(true);
    setMessage('');
    try {
      await operation();
      setMessage(success);
    } catch {
      setMessage(failure);
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  async function create() {
    await action(
      async () => {
        const poll = await engagementRequest('events/' + eventId + '/polls', engagementPollSchema, {
          question,
          options: options
            .split(/[,،]/u)
            .map((value) => value.trim())
            .filter(Boolean),
          multiple,
        });
        live.update([poll]);
        setQuestion('');
        setOptions('');
      },
      t('Poll created as a draft.', 'تم إنشاء الاستطلاع كمسودة.'),
      t('Unable to create poll.', 'تعذر إنشاء الاستطلاع.'),
    );
  }
  async function state(poll: EngagementPoll, next: 'launch' | 'close') {
    await action(
      async () => {
        live.update([
          await engagementRequest('polls/' + poll.id + '/' + next, engagementPollSchema, {}),
        ]);
      },
      t('Poll updated.', 'تم تحديث الاستطلاع.'),
      t('Unable to update poll.', 'تعذر تحديث الاستطلاع.'),
    );
  }
  async function moderate(item: EngagementQuestion, next: 'approve' | 'hide' | 'answer') {
    await action(
      async () => {
        live.update(
          [],
          [
            await engagementRequest(
              'questions/' + item.id + '/' + next,
              engagementQuestionSchema,
              {},
            ),
          ],
        );
      },
      t('Question updated.', 'تم تحديث السؤال.'),
      t('Unable to update question.', 'تعذر تحديث السؤال.'),
    );
  }
  return (
    <section className="grid gap-5">
      <div className="dash-panel">
        <p className="dash-eyebrow">VENTRO / ENGAGEMENT</p>
        <h2>{t('Live polling and Q&A', 'استطلاعات وأسئلة مباشرة')}</h2>
        {events.loading && <DashboardSkeleton locale={locale} compact />}
        {events.error && (
          <DashboardFailure status={events.error} retry={events.refresh} t={t} />
        )}{' '}
        {events.data && (
          <select
            value={eventId}
            disabled={pending}
            aria-label={t('Select event', 'اختر فعالية')}
            onChange={(e) => {
              setEventId(e.target.value);
              setMessage('');
            }}
          >
            <option value="">{t('Select event', 'اختر فعالية')}</option>
            {events.data.items.map((event) => (
              <option key={event.id} value={event.id}>
                {event.title}
              </option>
            ))}
          </select>
        )}
      </div>
      {eventId && (
        <>
          <div className="dash-panel grid gap-3">
            <h3>{t('Create poll', 'إنشاء استطلاع')}</h3>
            <Input
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder={t('Question', 'السؤال')}
            />
            <Input
              value={options}
              onChange={(e) => setOptions(e.target.value)}
              placeholder={t('Options separated by commas', 'خيارات مفصولة بفواصل')}
            />
            <label>
              <input
                type="checkbox"
                checked={multiple}
                onChange={(e) => setMultiple(e.target.checked)}
              />{' '}
              {t('Allow multiple choices', 'السماح باختيارات متعددة')}
            </label>
            <Button
              disabled={pending || !live.available || !question.trim() || !options.trim()}
              onClick={() => void create()}
            >
              {t('Save poll', 'حفظ الاستطلاع')}
            </Button>
            {message && <p role="status">{message}</p>}
          </div>
          <div className="grid gap-4">
            {polls.map((poll) => (
              <article className="dash-panel" key={poll.id}>
                <div className="flex justify-between gap-3">
                  <h3>{poll.question}</h3>
                  <strong>{poll.status}</strong>
                </div>
                <ul>
                  {poll.options.map((option) => (
                    <li key={option.id}>
                      {option.label}: {option.votes}
                    </li>
                  ))}
                </ul>
                {poll.status === 'DRAFT' && (
                  <Button disabled={pending} onClick={() => void state(poll, 'launch')}>
                    {t('Launch live', 'إطلاق مباشر')}
                  </Button>
                )}
                {poll.status === 'LIVE' && (
                  <Button
                    variant="outline"
                    disabled={pending}
                    onClick={() => void state(poll, 'close')}
                  >
                    {t('Close poll', 'إغلاق الاستطلاع')}
                  </Button>
                )}
              </article>
            ))}
          </div>
          <div className="dash-panel">
            <h3>{t('Audience questions', 'أسئلة الجمهور')}</h3>
            {live.available && !questions.length && (
              <p>{t('No audience questions yet.', 'لا توجد أسئلة من الجمهور بعد.')}</p>
            )}
            <ul className="grid gap-3 mt-5">
              {questions.map((item) => (
                <li key={item.id}>
                  <strong>{item.content}</strong> · {item.votes} {t('votes', 'أصوات')}
                  {item.answeredAt && ' ✓'}
                  <div className="flex flex-wrap gap-3 mt-3">
                    <Button
                      variant="outline"
                      disabled={pending}
                      onClick={() => void moderate(item, item.hidden ? 'approve' : 'hide')}
                    >
                      {item.hidden ? t('Approve', 'اعتماد') : t('Hide question', 'إخفاء السؤال')}
                    </Button>
                    <Button
                      variant="ghost"
                      disabled={pending || Boolean(item.answeredAt)}
                      onClick={() => void moderate(item, 'answer')}
                    >
                      {t('Mark answered', 'وضع علامة تمت الإجابة')}
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </>
      )}
    </section>
  );
}
