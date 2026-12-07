import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { DatabaseModule } from '../database/database.module';
import { RedisModule } from '../redis/redis.module';
import { OrganizationController, PlatformController } from './organization.controller';
import { OrganizationService } from './organization.service';
import { OrganizationOriginGuard, PlatformAdminGuard } from './organization.guards';
import { DashboardService } from './dashboard.service';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';
import { PlatformManagementController } from './platform.controller';
import { AccountSupportController } from './account-support.controller';
import { PlatformService } from './platform.service';
import { ApprovalService } from './approval.service';
import { PublicOrganizationController } from './public-organization.controller';
@Module({
  imports: [AuthModule, DatabaseModule, RedisModule],
  controllers: [
    PublicOrganizationController,
    OrganizationController,
    PlatformController,
    NotificationsController,
    PlatformManagementController,
    AccountSupportController,
  ],
  providers: [
    OrganizationService,
    DashboardService,
    NotificationsService,
    OrganizationOriginGuard,
    PlatformAdminGuard,
    PlatformService,
    ApprovalService,
  ],
  exports: [OrganizationService, OrganizationOriginGuard, ApprovalService],
})
export class OrganizationModule {}
