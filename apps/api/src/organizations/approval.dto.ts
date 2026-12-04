import { Equals, IsIn, IsInt, Min } from 'class-validator';
import { ReasonDto } from './platform.dto';

export class ApprovalDecisionDto extends ReasonDto {
  @IsIn(['APPROVE', 'REJECT']) decision!: 'APPROVE' | 'REJECT';
  @IsInt() @Min(0) version!: number;
  @Equals(true) confirmed!: true;
}
