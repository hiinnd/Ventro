'use client';
import { useCallback } from 'react';
import type { Locale } from '@ventro/types';
import { text } from '../../lib/marketing/site';
import { useEngagementRoom } from '../../lib/engagement/use-room';

export function PresenterResults({
  eventId,
  title,
  locale,
}: {
  eventId: string;
  title: string;
  locale: Locale;
}) {
  const t = useCallback((en: string, ar: string) => text(locale, en, ar), [locale]);
  const { polls, message, available } = useEngagementRoom(eventId, 'presenter', locale);
  return (
    <main className="container py-12" aria-live="polite">
      <p className="dash-eyebrow">VENTRO / PRESENTER</p>
      <h1>{title}</h1>
      <p>{t('Live audience results', 'نتائج الجمهور المباشرة')}</p>
      {message && <p role="alert">{message}</p>}
      {!message && available && !polls.length && (
        <p>{t('No polls have been created yet.', 'لم يُنشأ استطلاع بعد.')}</p>
      )}
      <div className="grid gap-6 mt-8">
        {polls.map((poll) => {
          const total = poll.options.reduce((sum, option) => sum + option.votes, 0);
          return (
            <article className="dash-panel" key={poll.id}>
              <div className="flex justify-between gap-4">
                <h2>{poll.question}</h2>
                <strong>{poll.status}</strong>
              </div>
              <ul className="grid gap-3 mt-5">
                {poll.options.map((option) => {
                  const share = total ? Math.round((option.votes / total) * 100) : 0;
                  return (
                    <li key={option.id}>
                      <div className="flex justify-between gap-4">
                        <span>{option.label}</span>
                        <strong>
                          {option.votes} · {share}%
                        </strong>
                      </div>
                      <div className="h-2 rounded-full bg-slate-200 dark:bg-slate-700 mt-2 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-[var(--color-lavender)]"
                          style={{ width: share + '%' }}
                        />
                      </div>
                    </li>
                  );
                })}
              </ul>
            </article>
          );
        })}
      </div>
    </main>
  );
}
