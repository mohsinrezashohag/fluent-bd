import { IsIn, IsOptional } from 'class-validator';

export class EndSessionDto {
  /** `completed` (normal end → charge) or `failed` (technical failure → auto-refund). */
  @IsOptional()
  @IsIn(['completed', 'failed'])
  outcome?: 'completed' | 'failed';
}
