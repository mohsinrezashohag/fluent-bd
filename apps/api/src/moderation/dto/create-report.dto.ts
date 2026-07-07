import { IsIn, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';
import { REPORT_TARGET_TYPES } from '../moderation.constants';

export class CreateReportDto {
  /** Polymorphic target kind — one of the known flaggable types (TD §0.5/§2.6). */
  @IsIn(REPORT_TARGET_TYPES)
  targetType!: string;

  /** The flagged object's id (a UUID in its owning context; existence not checked here, §7). */
  @IsUUID()
  targetId!: string;

  /** Why it's being reported. */
  @IsString()
  @MinLength(3)
  @MaxLength(1000)
  reason!: string;
}
