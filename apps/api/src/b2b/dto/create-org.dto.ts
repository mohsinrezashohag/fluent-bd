import { IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';

export class CreateOrgDto {
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  name!: string;

  /** Market the org belongs to — a cross-context catalogue id, stored as a plain UUID (no FK; §7). */
  @IsOptional()
  @IsUUID()
  marketId?: string;
}
