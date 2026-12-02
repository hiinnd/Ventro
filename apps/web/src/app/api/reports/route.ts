import { proxyOrganization } from '../../../lib/organizations/proxy';
export const dynamic = 'force-dynamic';
export const POST = (request: Request) =>
  proxyOrganization(request, { params: Promise.resolve({}) }, 'reports');
