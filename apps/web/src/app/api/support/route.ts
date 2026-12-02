import { proxyOrganization } from '../../../lib/organizations/proxy';
export const dynamic = 'force-dynamic';
export const GET = (request: Request) =>
  proxyOrganization(request, { params: Promise.resolve({}) }, 'support');
export const POST = GET;
