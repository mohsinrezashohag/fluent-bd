import { ApiProperty } from '@nestjs/swagger';

/**
 * OpenAPI response DTOs for the learner-facing engagement endpoints (CLAUDE.md §9). Plain typed classes —
 * the @nestjs/swagger CLI plugin fills `@ApiProperty` from the field types (the free-form notification
 * `payload` is decorated explicitly).
 */
export class ProgressTotalsDto {
  lessons!: number;
  minutes!: number;
}

export class ProgressStreakDto {
  current!: number;
  lastActiveOn!: string | null;
}

export class TrackProgressDto {
  trackId!: string;
  lessons!: number;
  minutes!: number;
}

export class ProgressViewDto {
  totals!: ProgressTotalsDto;
  streak!: ProgressStreakDto;
  tracks!: TrackProgressDto[];
}

export class NotificationViewDto {
  id!: string;
  channel!: string;
  template!: string;

  @ApiProperty({ type: 'object', additionalProperties: true })
  payload!: Record<string, unknown>;

  status!: string;
  read!: boolean;
  createdAt!: string;
}
