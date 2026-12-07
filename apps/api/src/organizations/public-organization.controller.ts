import { Controller, Get, Header, NotFoundException, Param, UseGuards } from '@nestjs/common';
import { AuthRate, AuthRateGuard } from '../auth/auth.guards';
import { PrismaService } from '../database/prisma.service';
import { organizationPublicationWhere } from './approval.policy';

@Controller('public/organizations')
@AuthRate('public-event')
@UseGuards(AuthRateGuard)
export class PublicOrganizationController {
  constructor(private readonly db: PrismaService) {}
  @Get(':slug')
  @Header('Cache-Control', 'no-store')
  async profile(@Param('slug') slug: string) {
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length > 80) throw new NotFoundException();
    const row = await this.db.organization.findFirst({
      where: { slug, ...organizationPublicationWhere },
      select: { id: true, slug: true, name: true, description: true, website: true },
    });
    if (!row) throw new NotFoundException('Organization unavailable');
    return { ...row, verified: true as const };
  }
}
