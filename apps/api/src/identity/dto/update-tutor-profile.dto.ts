import { ArrayUnique, IsArray, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

/** Partial update of a tutor's own profile. When `trackIds` is provided it REPLACES the taught-track
 *  set; omit it to leave tracks unchanged. */
export class UpdateTutorProfileDto {
  @IsOptional()
  @IsString()
  @MaxLength(120)
  headline?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  bio?: string;

  @IsOptional()
  @IsUUID()
  accentId?: string;

  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsUUID('4', { each: true })
  trackIds?: string[];
}
