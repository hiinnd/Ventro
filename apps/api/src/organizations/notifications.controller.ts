import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
  Header,
} from '@nestjs/common';
import {
  AuthRate,
  AuthRateGuard,
  SessionGuard,
  VerifiedEmailGuard,
  authenticated,
  type AuthRequest,
} from '../auth/auth.guards';
import { OrganizationOriginGuard } from './organization.guards';
import {
  NotificationPreferencesDto,
  NotificationQuery,
  ReadAllNotificationsDto,
  ReadNotificationDto,
} from './notifications.dto';
import { NotificationsService } from './notifications.service';
@Controller('notifications')
@AuthRate('org-read')
@UseGuards(OrganizationOriginGuard, AuthRateGuard, SessionGuard, VerifiedEmailGuard)
export class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}
  @Get() @Header('Cache-Control', 'no-store') list(
    @Req() req: AuthRequest,
    @Query() query: NotificationQuery,
  ) {
    return this.notifications.list(authenticated(req), query);
  }
  @Get('preferences') @Header('Cache-Control', 'no-store') preferences(@Req() req: AuthRequest) {
    return this.notifications.preferences(authenticated(req));
  }
  @Patch('preferences') @AuthRate('org-write') @Header('Cache-Control', 'no-store') save(
    @Req() req: AuthRequest,
    @Body() input: NotificationPreferencesDto,
  ) {
    return this.notifications.preferences(authenticated(req), input);
  }
  @Get('deliveries') @Header('Cache-Control', 'no-store') deliveries(
    @Req() req: AuthRequest,
    @Query() query: NotificationQuery,
  ) {
    return this.notifications.deliveries(authenticated(req), query);
  }
  @Post('read-all')
  @HttpCode(200)
  @AuthRate('org-write')
  @Header('Cache-Control', 'no-store')
  readAll(@Req() req: AuthRequest, @Body() body: ReadAllNotificationsDto) {
    return this.notifications.readAll(authenticated(req), body.organizationId);
  }
  @Patch(':notificationId') @AuthRate('org-write') @Header('Cache-Control', 'no-store') read(
    @Req() req: AuthRequest,
    @Param('notificationId', new ParseUUIDPipe({ version: '4' })) id: string,
    @Body() body: ReadNotificationDto,
  ) {
    return this.notifications.read(authenticated(req), id, body.read);
  }
}
