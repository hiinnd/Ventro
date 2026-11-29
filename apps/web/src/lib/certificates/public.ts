import { certificateVerificationSchema, publicPassportSchema } from '@ventro/types';
import { z } from 'zod';
import { authApiUrl } from '../auth/server';

const cursorSchema = z.uuid();
async function read<T>(path: string, schema: z.ZodType<T>) {
  try {
    const response = await fetch(new URL('/api/v1/' + path, authApiUrl('session')), {
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(6000),
    });
    if (response.status === 404 || response.status === 400) return { status: 404 as const };
    if (!response.ok) return { status: 503 as const };
    const parsed = schema.safeParse(await response.json());
    return parsed.success ? { status: 200 as const, data: parsed.data } : { status: 503 as const };
  } catch {
    return { status: 503 as const };
  }
}
export function readCertificateVerification(id: string) {
  if (!cursorSchema.safeParse(id).success) return Promise.resolve({ status: 404 as const });
  return read('certificates/verify/' + encodeURIComponent(id), certificateVerificationSchema);
}
export function readPublicPassport(slug: string, query: URLSearchParams = new URLSearchParams()) {
  if (!/^[a-z0-9-]{1,80}$/.test(slug)) return Promise.resolve({ status: 404 as const });
  for (const key of query.keys()) {
    if (
      !['certificateCursor', 'attendanceCursor', 'limit'].includes(key) ||
      query.getAll(key).length !== 1
    )
      return Promise.resolve({ status: 404 as const });
    const valid =
      key === 'limit'
        ? /^(?:[1-9]\d?|100)$/.test(query.get(key)!)
        : cursorSchema.safeParse(query.get(key)).success;
    if (!valid) return Promise.resolve({ status: 404 as const });
  }
  return read(
    'passports/' + encodeURIComponent(slug) + (query.size ? '?' + query.toString() : ''),
    publicPassportSchema,
  );
}
