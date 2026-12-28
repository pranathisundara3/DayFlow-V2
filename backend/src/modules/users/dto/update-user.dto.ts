import { IsObject, IsOptional, IsString, MaxLength, MinLength, Validate, ValidatorConstraint, ValidatorConstraintInterface } from 'class-validator';

@ValidatorConstraint({ name: 'smallJson' })
class SmallJson implements ValidatorConstraintInterface {
  validate(value: unknown) {
    return JSON.stringify(value ?? {}).length <= 5000;
  }
  defaultMessage() {
    return 'preferences is too large';
  }
}

export class UpdateUserDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  username?: string;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  phoneNumber?: string;

  @IsOptional()
  @IsString()
  @MaxLength(3_000_000)
  photoUrl?: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  theme?: string;

  @IsOptional()
  @IsObject()
  @Validate(SmallJson)
  preferences?: Record<string, unknown>;
}