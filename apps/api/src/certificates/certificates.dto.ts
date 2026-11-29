import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Matches,
  IsInt,
  Min,
} from 'class-validator';
import { Type } from 'class-transformer';

export class SaveCertificateTemplateDto {
  @IsString() @MaxLength(120) @Matches(/\S/) name!: string;
  @IsOptional() @IsString() @MaxLength(2000) body?: string;
  @IsOptional() @IsNumber() @Min(0) @Max(1000) learningHours?: number;
  @IsOptional() @IsBoolean() requiresEventCheckIn?: boolean;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ArrayUnique()
  @IsUUID('4', { each: true })
  requiredSessionIds?: string[];
}

export class RevokeCertificateDto {
  @IsString() @MaxLength(500) @Matches(/\S/) reason!: string;
}

export class CertificatePageQuery {
  @IsOptional() @IsUUID('4') cursor?: string;
  @IsOptional() @IsUUID('4') certificateCursor?: string;
  @IsOptional() @IsUUID('4') attendanceCursor?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limit?: number;
}

export class PassportVisibilityDto {
  @IsBoolean() profileVisible!: boolean;
  @IsBoolean() eventsVisible!: boolean;
  @IsBoolean() certificatesVisible!: boolean;
  @IsBoolean() attendanceVisible!: boolean;
  @IsBoolean() learningHoursVisible!: boolean;
}
