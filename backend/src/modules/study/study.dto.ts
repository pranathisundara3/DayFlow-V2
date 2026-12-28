import { PartialType } from '@nestjs/mapped-types';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsMongoId,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { DATE_REGEX, MASTERIES, RATINGS } from './study-schedule';

const DATE_MESSAGE = 'must be a YYYY-MM-DD date';

export class StudySessionDto {
  @IsString()
  @Matches(DATE_REGEX, { message: `date ${DATE_MESSAGE}` })
  date!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(100)
  subject!: string;

  @IsOptional()
  @IsMongoId()
  subjectId?: string | null;

  @IsOptional()
  @IsMongoId()
  topicId?: string | null;

  @IsInt()
  @Min(1)
  @Max(1440)
  minutes!: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1440)
  pausedMinutes?: number;

  @IsOptional()
  @IsIn(['timer', 'manual'])
  source?: 'timer' | 'manual';

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;
}
export class UpdateStudySessionDto extends PartialType(StudySessionDto) {}

export class SubjectDto {
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  name!: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(10000)
  plannedHours?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(168)
  weeklyTargetHours?: number;
}
export class UpdateSubjectDto extends PartialType(SubjectDto) {}

export class TopicDto {
  @IsMongoId()
  subjectId!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(150)
  name!: string;
}

export class UpdateTopicDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(150)
  name?: string;

  @IsOptional()
  @IsBoolean()
  completed?: boolean;

  @IsOptional()
  @IsIn(MASTERIES)
  mastery?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;

  /** The client's local date; used for scheduling only, never stored. */
  @IsOptional()
  @Matches(DATE_REGEX, { message: `today ${DATE_MESSAGE}` })
  today?: string;
}

export class ReviseTopicDto {
  @IsString()
  @Matches(DATE_REGEX, { message: `date ${DATE_MESSAGE}` })
  date!: string;

  @IsIn(RATINGS)
  rating!: 'again' | 'good' | 'easy';
}

export class ExamDto {
  @IsString()
  @MinLength(1)
  @MaxLength(150)
  title!: string;

  @IsString()
  @Matches(DATE_REGEX, { message: `date ${DATE_MESSAGE}` })
  date!: string;

  @IsOptional()
  @IsMongoId()
  subjectId?: string | null;

  @IsOptional()
  @IsIn(['exam', 'deadline'])
  type?: 'exam' | 'deadline';
}
export class UpdateExamDto extends PartialType(ExamDto) {}

export class TopicsQueryDto {
  @IsOptional()
  @IsMongoId()
  subjectId?: string;
}

export class AiRequestDto {
  @IsIn(['explain', 'summarize', 'quiz', 'revision'])
  mode!: 'explain' | 'summarize' | 'quiz' | 'revision';

  @IsOptional()
  @IsString()
  @MaxLength(200)
  topic?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  subject?: string;

  @IsOptional()
  @IsString()
  @MaxLength(20000)
  text?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(15)
  count?: number;
}
