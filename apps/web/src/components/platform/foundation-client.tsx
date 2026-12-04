'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { z } from 'zod';
import type { Locale } from '@ventro/types';
import {
  Button,
  ErrorState,
  FormField,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Skeleton,
} from '@ventro/ui';
import { text } from '../../lib/marketing/site';
export const copy = (locale: Locale) => (en: string, ar: string) => text(locale, en, ar);
export const messageSchema = z.object({ message: z.string() });
class RequestError extends Error {
  constructor(readonly status: number) {
    super('Request unsuccessful');
  }
}
export async function foundationRequest<T>(
  path: string,
  schema: z.ZodType<T>,
  method = 'GET',
  body?: object,
  signal?: AbortSignal,
) {
  const response = await fetch('/api/' + path, {
    method,
    credentials: 'same-origin',
    cache: 'no-store',
    signal,
    headers:
      method === 'GET' ? undefined : { 'X-Ventro-CSRF': '1', 'Content-Type': 'application/json' },
    body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
  });
  if (!response.ok) throw new RequestError(response.status);
  return schema.parse(await response.json());
}
export function useFoundation<T>(path: string, schema: z.ZodType<T>, locale: Locale) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState(false);
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision((x) => x + 1), []);
  const t = copy(locale);
  useEffect(() => {
    const abort = new AbortController();
    setData(undefined);
    setError(false);
    void foundationRequest(path, schema, 'GET', undefined, abort.signal)
      .then((value) => {
        if (!abort.signal.aborted) setData(value);
      })
      .catch(() => {
        if (!abort.signal.aborted) setError(true);
      });
    return () => abort.abort();
  }, [path, schema, revision]);
  return {
    data,
    refresh,
    state: error ? (
      <ErrorState
        title={t('Unable to load', 'تعذّر التحميل')}
        description={t('Check your access or try again.', 'تحقق من صلاحياتك أو حاول مجددًا.')}
        action={
          <Button onClick={refresh} variant="outline">
            {t('Try again', 'حاول مجددًا')}
          </Button>
        }
      />
    ) : !data ? (
      <div role="status" aria-label={t('Loading', 'جارٍ التحميل')}>
        <Skeleton className="h-24" />
      </div>
    ) : null,
  };
}
export function useFoundationAction(locale: Locale) {
  const [pending, setPending] = useState(false),
    [notice, setNotice] = useState(''),
    [failed, setFailed] = useState(false);
  const lock = useRef(false);
  const t = copy(locale);
  async function run(action: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setPending(true);
    setNotice('');
    setFailed(false);
    try {
      await action();
      setNotice(t('Saved.', 'تم الحفظ.'));
    } catch (error) {
      setFailed(true);
      setNotice(
        error instanceof RequestError && error.status === 401
          ? t('Sign in again to continue.', 'سجّل الدخول مجددًا للمتابعة.')
          : error instanceof RequestError && error.status === 429
            ? t('Too many requests. Try again later.', 'طلبات كثيرة. حاول لاحقًا.')
            : t(
                'Request unsuccessful. Check permissions, plan limits, ownership and current data, then reload before retrying.',
                'تعذّر إكمال الطلب. تحقق من الصلاحيات وحدود الخطة والملكية والبيانات الحالية، ثم أعد التحميل قبل المحاولة.',
              ),
      );
    } finally {
      lock.current = false;
      setPending(false);
    }
  }
  return {
    pending,
    run,
    notice: notice ? (
      <p
        role={failed ? 'alert' : 'status'}
        className={failed ? 'text-danger' : 'workspace-success'}
      >
        {notice}
      </p>
    ) : null,
  };
}
const names: Record<string, [string, string]> = {
  FREE: ['Free', 'المجانية'],
  PRO: ['Pro', 'الاحترافية'],
  BUSINESS: ['Business', 'الأعمال'],
  ACTIVE: ['Active', 'نشط'],
  DISABLED: ['Disabled', 'معطّل'],
  TRIALING: ['Trial', 'تجريبي'],
  PAST_DUE: ['Past due', 'متأخر'],
  CANCELLED: ['Cancelled', 'ملغى'],
  EXPIRED: ['Expired', 'منتهٍ'],
  OPEN: ['Open', 'مفتوح'],
  IN_REVIEW: ['In review', 'قيد المراجعة'],
  RESOLVED: ['Resolved', 'تم الحل'],
  DISMISSED: ['Dismissed', 'مرفوض'],
  DRAFT: ['Draft', 'مسودة'],
  PUBLISHED: ['Published', 'منشور'],
  UNPUBLISHED: ['Unpublished', 'غير منشور'],
};
export function statusLabel(locale: Locale, value: string) {
  return names[value]?.[locale === 'ar' ? 1 : 0] ?? value;
}
export function FoundationSelect({
  label,
  value,
  options,
  onChange,
  locale,
  disabled,
  optionLabel,
}: {
  label: string;
  value: string;
  options: string[];
  onChange: (value: string) => void;
  locale: Locale;
  disabled?: boolean;
  optionLabel?: (value: string) => string;
}) {
  return (
    <Select value={value} onValueChange={onChange} disabled={disabled}>
      <FormField label={label}>
        <SelectTrigger>
          <SelectValue />
        </SelectTrigger>
      </FormField>
      <SelectContent>
        {options.map((option) => (
          <SelectItem key={option} value={option}>
            {optionLabel ? optionLabel(option) : statusLabel(locale, option)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
