import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';
export class NotificationQuery {
  @IsOptional() @IsUUID('4') cursor?: string;
  @IsOptional() @IsUUID('4') organizationId?: string;
  @IsIn(['ALL', 'UNREAD']) filter: 'ALL' | 'UNREAD' = 'ALL';
  @Type(() => Number) @IsInt() @Min(1) @Max(100) limit = 25;
}
export class ReadNotificationDto {
  @IsBoolean() read!: boolean;
}
export class ReadAllNotificationsDto {
  @IsOptional() @IsUUID('4') organizationId?: string;
}
export class NotificationPreferencesDto {
  @IsOptional() @IsBoolean() registrationEmail?: boolean;
  @IsOptional() @IsBoolean() eventEmail?: boolean;
  @IsOptional() @IsBoolean() certificateEmail?: boolean;
  @IsOptional() @IsBoolean() invitationEmail?: boolean;
}
