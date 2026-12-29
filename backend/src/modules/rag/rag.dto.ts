import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsOptional, IsString, MaxLength, MinLength, ValidateNested } from 'class-validator';

export class EmbedDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(64)
  @IsString({ each: true })
  @MaxLength(4000, { each: true })
  texts!: string[];

  /** 'query' for a search question, 'document' (default) for note text being indexed. */
  @IsOptional()
  @IsIn(['query', 'document'])
  kind?: 'query' | 'document';
}

export class PassageDto {
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  id!: string;

  @IsString()
  @MaxLength(200)
  title!: string;

  @IsString()
  @MaxLength(1500)
  text!: string;
}

export class AskDto {
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  question!: string;

  @IsArray()
  @ArrayMaxSize(8)
  @ValidateNested({ each: true })
  @Type(() => PassageDto)
  passages!: PassageDto[];
}
