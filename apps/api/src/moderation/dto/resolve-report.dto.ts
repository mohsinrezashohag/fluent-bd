import { IsIn, IsString, MaxLength, MinLength } from 'class-validator';
import { REPORT_RESOLUTION } from '../moderation.constants';

export class ResolveReportDto {
  /** The terminal resolution: `actioned` (we acted) or `dismissed` (no action). */
  @IsIn(REPORT_RESOLUTION)
  action!: 'actioned' | 'dismissed';

  /** Staff note explaining the decision — recorded in the audit log (CLAUDE.md §10). */
  @IsString()
  @MinLength(3)
  @MaxLength(1000)
  note!: string;
}
