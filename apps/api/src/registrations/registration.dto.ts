import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEmail,
  IsEnum,
  IsDefined,
  IsIn,
  IsObject,
  IsOptional,
  IsString,
  ValidateIf,
  Matches,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { FormFieldType } from '../generated/prisma/client';
import { PageDto } from '../organizations/organization.dto';

export class VisibilityRuleDto {
  @IsString() @Matches(/^[a-z][a-z0-9_]{0,63}$/) field!: string;
  @IsDefined() equals!: string | boolean | number;
}

export class FormFieldDto {
  @IsString() @Matches(/^[a-z][a-z0-9_]{0,63}$/) key!: string;
  @IsEnum(FormFieldType) type!: FormFieldType;
  @IsString() @Matches(/\S/) @MaxLength(180) label!: string;
  @ValidateIf((_, value) => value !== undefined) @IsString() @MaxLength(500) helpText?: string;
  @IsBoolean() required!: boolean;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  @MaxLength(120, { each: true })
  options?: string[];
  @IsOptional()
  @ValidateNested()
  @Type(() => VisibilityRuleDto)
  visibilityRule?: VisibilityRuleDto | null;
}
export class SaveFormDto {
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => FormFieldDto)
  fields!: FormFieldDto[];
}
export class SubmitRegistrationDto {
  @IsObject() answers!: Record<string, unknown>;
  @ValidateIf((_, value) => value !== undefined) @IsIn(['GUEST', 'ACCOUNT']) registrationType?:
    'GUEST' | 'ACCOUNT';
  @ValidateIf((value: SubmitRegistrationDto) => value.registrationType === 'GUEST')
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @Matches(/\S/)
  @MaxLength(100)
  guestName?: string;
  @ValidateIf((value: SubmitRegistrationDto) => value.registrationType === 'GUEST')
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsEmail()
  @MaxLength(254)
  guestEmail?: string;
  @ValidateIf((_, value) => value !== undefined) @IsIn(['en', 'ar']) locale?: 'en' | 'ar';
}
export class RegistrationListQuery extends PageDto {
  @IsOptional() @IsString() @MaxLength(100) q?: string;
  @IsOptional() @IsIn(['CONFIRMED', 'CANCELLED']) status?: string;
}
export class RegistrationExportQuery {
  @IsOptional() @IsString() @MaxLength(100) q?: string;
  @IsOptional() @IsIn(['CONFIRMED', 'CANCELLED']) status?: string;
  @IsOptional() @IsIn(['en', 'ar']) locale?: 'en' | 'ar';
}
