'use client';
import { useCallback, useEffect, useState } from 'react';
import { io } from 'socket.io-client';
import {
  engagementErrorSchema,
  engagementStateSchema,
  type EngagementPoll,
  type EngagementQuestion,
  type EngagementState,
  type EngagementView,
  type Locale,
} from '@ventro/types';
import { emptyRoom, mergeRoom } from './state';
import { engagementRequest, EngagementFailure } from './client';

export function useEngagementRoom(eventId: string, view: EngagementView, locale: Locale) {
  const [state, setState] = useState(() => emptyRoom(eventId, view));
  const [message, setMessage] = useState('');
  const merge = useCallback(
    (packet: EngagementState) => setState((current) => mergeRoom(current, packet)),
    [],
  );
  useEffect(() => {
    setState(emptyRoom(eventId, view));
    setMessage('');
    if (!eventId) return;
    const t = (en: string, ar: string) => (locale === 'ar' ? ar : en);
    const controller = new AbortController();
    let active = true,
      receivedSocketState = false,
      terminal = false,
      attempts = 0;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const socket = io('/engagement', {
      path: '/socket.io',
      addTrailingSlash: false,
      withCredentials: true,
      forceNew: true,
      transports: ['websocket', 'polling'],
      tryAllTransports: true,
      reconnectionDelay: 500,
      reconnectionDelayMax: 10000,
      timeout: 8000,
    });
    const join = () => socket.emit('room:join', { eventId, view, protocol: 2 });
    const reconnect = () => {
      if (retry || !active || terminal) return;
      retry = setTimeout(
        () => {
          retry = undefined;
          if (!active || terminal) return;
          if (socket.connected) join();
          else socket.connect();
        },
        Math.min(10000, 500 * 2 ** attempts++),
      );
    };
    const denied = (code?: string) => {
      terminal = true;
      clearTimeout(retry);
      retry = undefined;
      setState(emptyRoom(eventId, view));
      setMessage(
        code === 'RATE_LIMITED'
          ? t(
              'Too many live requests. Please try again shortly.',
              'طلبات مباشرة كثيرة. يرجى المحاولة بعد قليل.',
            )
          : t(
              'You are not authorized for this room. Check your session and event access.',
              'غير مصرح لك بدخول هذه الغرفة. تحقق من الجلسة وصلاحية الوصول إلى الفعالية.',
            ),
      );
      socket.disconnect();
    };
    void engagementRequest(
      'events/' + eventId + '/state?view=' + view,
      engagementStateSchema,
      undefined,
      controller.signal,
    )
      .then((packet) => {
        if (active && !receivedSocketState && !terminal) merge(packet);
      })
      .catch((error: unknown) => {
        if (!active || controller.signal.aborted || receivedSocketState) return;
        if (error instanceof EngagementFailure && [401, 403, 404].includes(error.status)) denied();
        else setMessage(t('Unable to join the live room.', 'تعذر الانضمام إلى الغرفة المباشرة.'));
      });
    socket.on('connect', () => {
      if (!terminal) join();
    });
    socket.on('room:ready', () => {
      attempts = 0;
      clearTimeout(retry);
      retry = undefined;
    });
    socket.on('room:state', (input: unknown) => {
      if (!active || terminal) return;
      const parsed = engagementStateSchema.safeParse(input);
      if (!parsed.success || parsed.data.eventId !== eventId || parsed.data.view !== view) {
        setMessage(
          t(
            'Live updates could not be read. Reconnecting.',
            'تعذرت قراءة التحديثات المباشرة. جارٍ إعادة الاتصال.',
          ),
        );
        reconnect();
        return;
      }
      if (parsed.data.complete) receivedSocketState = true;
      merge(parsed.data);
      setMessage('');
    });
    socket.on('room:error', (input: unknown) => {
      if (!active || terminal) return;
      const error = engagementErrorSchema.safeParse(input);
      if (error.success && error.data.retryable === false) {
        denied(error.data.code);
        return;
      }
      setMessage(
        t(
          'Live updates are temporarily unavailable. Reconnecting.',
          'التحديثات المباشرة غير متاحة مؤقتًا. جارٍ إعادة الاتصال.',
        ),
      );
      reconnect();
    });
    socket.on(
      'connect_error',
      (error: Error & { data?: { code?: string; retryable?: boolean } }) => {
        if (!active || terminal) return;
        const data = engagementErrorSchema.safeParse(error.data);
        if (data.success && data.data.retryable === false) {
          denied(data.data.code);
          return;
        }
        setMessage(
          t(
            'Live connection interrupted. Reconnecting.',
            'انقطع الاتصال المباشر. جارٍ إعادة الاتصال.',
          ),
        );
        if (!socket.active) reconnect();
      },
    );
    socket.on('disconnect', () => {
      if (active && !terminal) {
        setMessage(
          t(
            'Live connection interrupted. Reconnecting.',
            'انقطع الاتصال المباشر. جارٍ إعادة الاتصال.',
          ),
        );
        if (!socket.active) reconnect();
      }
    });
    socket.on('action:error', () => {
      if (active) setMessage(t('That action could not be completed.', 'تعذر إكمال هذا الإجراء.'));
    });
    const resync = setInterval(() => {
      if (active && socket.connected && !terminal) join();
    }, 30000);
    return () => {
      active = false;
      controller.abort();
      clearTimeout(retry);
      clearInterval(resync);
      socket.removeAllListeners();
      socket.disconnect();
    };
  }, [eventId, view, locale, merge]);
  const update = useCallback(
    (polls: EngagementPoll[] = [], questions: EngagementQuestion[] = []) =>
      merge({
        eventId,
        view,
        complete: false,
        polls,
        questions,
        closedPolls: [],
        hiddenQuestions: [],
      }),
    [eventId, view, merge],
  );
  const current =
    state.eventId === eventId && state.view === view ? state : emptyRoom(eventId, view);
  return {
    available: current.available,
    message,
    polls: Object.values(current.polls).sort(
      (a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id),
    ),
    questions: Object.values(current.questions).sort(
      (a, b) =>
        b.votes - a.votes || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
    ),
    update,
  };
}
