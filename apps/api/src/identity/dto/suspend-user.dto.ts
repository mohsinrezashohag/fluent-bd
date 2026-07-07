import { IsString, MaxLength, MinLength } from 'class-validator';

export class SuspendUserDto {
  /** Why the account is being suspended — recorded in the audit log (CLAUDE.md §10). */
  @IsString()
  @MinLength(3)
  @MaxLength(1000)
  reason!: string;
}
