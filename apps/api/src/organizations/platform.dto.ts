import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsISO8601,
  IsOptional,
  IsString,
  Matches,
  Length,
  MaxLength,
  IsInt,
  Min,
} from 'class-validator';
import { PageDto } from './organization.dto';
const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
export class PlatformQuery extends PageDto {
  @IsOptional() @Matches(/^[a-f0-9-]{36}$/i) organizationId?: string;
  @IsOptional() @IsString() @MaxLength(80) category?: string;
  @IsOptional() @IsISO8601({ strict: true }) from?: string;
  @IsOptional() @IsISO8601({ strict: true }) to?: string;
  @IsOptional() @IsIn(['DRAFT', 'PUBLISHED', 'UNPUBLISHED', 'CANCELLED']) publication?:
    'DRAFT' | 'PUBLISHED' | 'UNPUBLISHED' | 'CANCELLED';
  @IsOptional() @IsIn(['ALL', 'BLOCKED', 'UNBLOCKED']) moderation?: 'ALL' | 'BLOCKED' | 'UNBLOCKED';
  @IsOptional()
  @IsIn([
    'NOT_SUBMITTED',
    'PENDING',
    'APPROVED',
    'REJECTED',
    'LEGACY',
    'INFORMATION_REQUIRED',
    'SUSPENDED',
  ])
  approval?:
    | 'NOT_SUBMITTED'
    | 'PENDING'
    | 'APPROVED'
    | 'REJECTED'
    | 'LEGACY'
    | 'INFORMATION_REQUIRED'
    | 'SUSPENDED';
  @IsOptional() @IsString() @MaxLength(120) q?: string;
  @IsOptional() @IsIn(['OPEN', 'IN_REVIEW', 'RESOLVED', 'DISMISSED']) state?:
    'OPEN' | 'IN_REVIEW' | 'RESOLVED' | 'DISMISSED';
}
export class ReasonDto {
  @Transform(trim) @IsString() @Length(5, 500) reason!: string;
}
export class AccountStatusDto extends ReasonDto {
  @IsIn(['ACTIVE', 'DISABLED']) status!: 'ACTIVE' | 'DISABLED';
}
export class OrganizationStatusDto extends ReasonDto {
  @IsBoolean() archived!: boolean;
}
export class ModerationDto extends ReasonDto {
  @IsOptional() @IsBoolean() blocked?: boolean;
  @IsOptional() @IsIn(['HIDE', 'BLOCK', 'SUSPEND', 'CANCEL', 'CLEAR']) action?:
    'HIDE' | 'BLOCK' | 'SUSPEND' | 'CANCEL' | 'CLEAR';
}
export class SubscriptionDto extends ReasonDto {
  @IsIn(['FREE', 'PRO', 'BUSINESS']) plan!: 'FREE' | 'PRO' | 'BUSINESS';
  @IsIn(['ACTIVE', 'TRIALING', 'PAST_DUE', 'CANCELLED', 'EXPIRED']) state!:
    'ACTIVE' | 'TRIALING' | 'PAST_DUE' | 'CANCELLED' | 'EXPIRED';
  @IsOptional() @IsISO8601({ strict: true }) endsAt?: string;
  @IsInt() @Min(0) revision!: number;
}
export class SupportDto {
  @Transform(trim) @IsString() @Length(5, 180) subject!: string;
  @Transform(trim) @IsString() @Length(10, 4000) message!: string;
}
export class SupportReviewDto {
  @IsIn(['OPEN', 'IN_REVIEW', 'RESOLVED', 'DISMISSED']) state!:
    'OPEN' | 'IN_REVIEW' | 'RESOLVED' | 'DISMISSED';
  @Transform(trim) @IsString() @Length(5, 4000) response!: string;
}
export class ReportDto extends ReasonDto {
  @IsString() @Length(1, 120) @Matches(/^[a-z0-9-]+$/) eventSlug!: string;
}
export class ReportReviewDto {
  @IsIn(['OPEN', 'IN_REVIEW', 'RESOLVED', 'DISMISSED']) state!:
    'OPEN' | 'IN_REVIEW' | 'RESOLVED' | 'DISMISSED';
  @Transform(trim) @IsString() @Length(5, 1000) reviewNote!: string;
}
