import { IsInt, IsISO8601, IsUUID, Max, Min } from 'class-validator';

export class CreateBookingDto {
  @IsUUID()
  tutorId!: string;

  /** Lesson start time (ISO-8601). Must be in the future (enforced in the service). */
  @IsISO8601()
  scheduledStart!: string;

  @IsInt()
  @Min(15)
  @Max(180)
  durationMin!: number;
}
