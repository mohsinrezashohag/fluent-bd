import { IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

/** Tutor application profile fields. The intro video is sent as a multipart file part, not here. */
export class CreateTutorApplicationDto {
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
}
