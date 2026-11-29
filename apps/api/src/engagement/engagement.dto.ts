import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsIn,
  IsOptional,
  Matches,
  IsArray,
  IsBoolean,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from 'class-validator';
export class CreatePollDto {
  @IsString() @MinLength(1) @MaxLength(500) question!: string;
  @IsArray()
  @ArrayMinSize(2)
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(200, { each: true })
  @Matches(/\S/, { each: true })
  options!: string[];
  @IsBoolean() multiple!: boolean;
}
export class VotePollDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @ArrayUnique()
  @IsUUID('4', { each: true })
  optionIds!: string[];
}
export class QuestionDto {
  @IsString() @MinLength(1) @MaxLength(1000) @Matches(/\S/) content!: string;
}
export class EngagementViewQuery {
  @IsOptional()
  @IsIn(['participant', 'organizer', 'presenter'])
  view?: 'participant' | 'organizer' | 'presenter';
}
