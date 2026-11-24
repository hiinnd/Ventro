import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsEnum,
  IsInt,
  IsISO8601,
  IsTimeZone,
  ValidateIf,
  IsOptional,
  IsString,
  IsUrl,
  IsUUID,
  Max,
  MaxLength,
  Matches,
  Min,
  ValidateNested,
} from 'class-validator';
import { EventLocationType, EventVisibility } from '../generated/prisma/client';
import { PageDto } from '../organizations/organization.dto';

export class SpeakerDto {
  @ValidateIf((_, value) => value !== undefined) @IsUUID('4') id?: string;
  @IsString() @Matches(/\S/) @MaxLength(120) name!: string;
  @ValidateIf((_, value) => value !== undefined) @IsString() @MaxLength(160) title?: string;
  @ValidateIf((_, value) => value !== undefined) @IsString() @MaxLength(2000) bio?: string;
}
export class EventSessionDto {
  @ValidateIf((_, value) => value !== undefined) @IsUUID('4') id?: string;
  @IsString() @Matches(/\S/) @MaxLength(180) title!: string;
  @ValidateIf((_, value) => value !== undefined) @IsString() @MaxLength(3000) description?: string;
  @IsISO8601({ strict: true }) @Matches(/T.*(?:Z|[+-]\d{2}:\d{2})$/) startsAt!: string;
  @IsISO8601({ strict: true }) @Matches(/T.*(?:Z|[+-]\d{2}:\d{2})$/) endsAt!: string;
  @ValidateIf((_, value) => value !== undefined) @IsInt() @Min(0) speakerIndex?: number;
}
export class EventDraftDto {
  @ValidateIf((_, value) => value !== undefined) @IsString() @MaxLength(180) title?: string;
  @ValidateIf((_, value) => value !== undefined) @IsString() @MaxLength(10000) description?: string;
  @ValidateIf((_, value) => value !== undefined) @IsString() @MaxLength(80) category?: string;
  @ValidateIf((_, value) => value !== undefined)
  @IsEnum(EventVisibility)
  visibility?: EventVisibility;
  @ValidateIf((_, value) => value !== undefined)
  @IsEnum(EventLocationType)
  locationType?: EventLocationType;
  @ValidateIf((_, value) => value !== undefined) @IsString() @MaxLength(300) venue?: string;
  @ValidateIf((_, value) => value !== undefined && value !== '')
  @IsUrl({ protocols: ['https'], require_protocol: true })
  @MaxLength(500)
  onlineUrl?: string;
  @ValidateIf((_, value) => value !== undefined) @IsTimeZone() @MaxLength(80) timezone?: string;
  @IsOptional() @IsISO8601({ strict: true }) @Matches(/T.*(?:Z|[+-]\d{2}:\d{2})$/) startsAt?:
    string | null;
  @IsOptional() @IsISO8601({ strict: true }) @Matches(/T.*(?:Z|[+-]\d{2}:\d{2})$/) endsAt?:
    string | null;
  @IsOptional() @IsInt() @Min(1) @Max(1000000) capacity?: number | null;
  @IsOptional()
  @IsISO8601({ strict: true })
  @Matches(/T.*(?:Z|[+-]\d{2}:\d{2})$/)
  registrationDeadline?: string | null;
  @ValidateIf((_, value) => value !== undefined)
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => SpeakerDto)
  speakers?: SpeakerDto[];
  @ValidateIf((_, value) => value !== undefined)
  @IsArray()
  @ArrayMaxSize(250)
  @ValidateNested({ each: true })
  @Type(() => EventSessionDto)
  sessions?: EventSessionDto[];
}
export class PublicEventQuery extends PageDto {
  @IsOptional() @IsString() @MaxLength(80) q?: string;
  @IsOptional() @IsString() @MaxLength(80) category?: string;
}
