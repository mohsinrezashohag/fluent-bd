import { IsDateString, IsOptional, IsUUID } from 'class-validator';

export class CreatePayoutRunDto {
  /** Pay just this tutor; omit to pay all tutors with accrued earnings. */
  @IsOptional()
  @IsUUID()
  tutorUserId?: string;

  @IsOptional()
  @IsDateString()
  scheduledFor?: string;
}
