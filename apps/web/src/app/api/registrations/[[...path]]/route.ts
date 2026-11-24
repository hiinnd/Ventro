import { proxyRegistration } from '../../../../lib/registrations/proxy';
export const dynamic = 'force-dynamic';
export async function GET(request: Request, context: { params: Promise<{ path?: string[] }> }) {
  return proxyRegistration(request, context);
}
export async function POST(request: Request, context: { params: Promise<{ path?: string[] }> }) {
  return proxyRegistration(request, context);
}
