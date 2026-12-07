import { Equals, IsIn, IsInt, IsString, Length, Matches, MaxLength, Min } from 'class-validator';
import { Transform } from 'class-transformer';
import type { VerificationDetails } from '@ventro/types';
import { ReasonDto } from './platform.dto';

export class ApprovalDecisionDto extends ReasonDto {
  @IsIn(['APPROVE', 'REJECT', 'REQUEST_INFORMATION', 'SUSPEND']) decision!:
    'APPROVE' | 'REJECT' | 'REQUEST_INFORMATION' | 'SUSPEND';
  @IsInt() @Min(0) version!: number;
  @Equals(true) confirmed!: true;
}

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);
export class OrganizationVerificationDto implements VerificationDetails {
  @IsIn([
    'COMPANY',
    'EDUCATIONAL_INSTITUTION',
    'TRAINING_PROVIDER',
    'NONPROFIT',
    'COMMUNITY',
    'OTHER',
  ])
  organizationType!: VerificationDetails['organizationType'];
  @Transform(trim) @IsString() @Length(2, 180) legalName!: string;
  @Matches(/^[A-Z]{2}$/) countryCode!: string;
  @Transform(trim) @IsString() @MaxLength(100) registrationNumber!: string;
  @Transform(trim) @IsString() @MaxLength(300) affiliation!: string;
}
