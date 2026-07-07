import { IsOptional, IsString, MaxLength } from 'class-validator';

export class ReinstateUserDto {
  /** Optional note explaining the reinstatement — recorded in the audit log (CLAUDE.md §10). */
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;
}
